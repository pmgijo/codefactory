import { createHash } from "node:crypto";
import { resolve, sep } from "node:path";
import {
  STUDIO_CODE_SOURCE,
  type StudioCapability,
  type StudioContract,
  type StudioDoc,
  type StudioLegacyModule,
  type StudioParity,
  type StudioParityItem,
  type StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { conflict } from "../errors";
import { askJson, eachLimited } from "./ask";
import { type CodeUnit, searchCodeAsync, searchTerms, unitsOf } from "./code-index";
import { checkContract, contractsOf } from "./downstream";
import { legacyRoot, readInventory } from "./legacy-files";
import { someText, text, upTo } from "./lenient";
import { readText } from "./material";
import { searchNewApp } from "./new-app-search";
import type { StudioService } from "./studio-service";
import { keepTraces } from "./trace-files";

/**
 * The parity check: for each capability the old app's features are mapped to, one agent reads
 * the legacy code for those features and the new app's code for the capability, and compares
 * them rule by rule and field by field. Each point is Matches, Different, Missing (only the
 * old app does it) or Only in new, with where each side does it and how sure the agent is.
 * Calls to other systems that stay as they are must send exactly the same (`downstream.ts`); how
 * either app stores its data isn't compared. An answer is saved with the code it was given, so
 * checking again asks only where either side changed. Retired features and rules are left out.
 */

/** Capabilities checked at the same time. */
const PARITY_LANES = 3;
const LEGACY_FILE_MAX = 20_000;
const LEGACY_TOTAL_MAX = 60_000;

const SYSTEM = [
  "You are a senior engineer checking that a new application does exactly what the legacy application it replaces did, for one capability.",
  "Answer with one JSON object and nothing else.",
].join(" ");

const Ref = z
  .object({ path: someText(1_000), line: z.int().positive().nullable().catch(null) })
  .nullable()
  .catch(null);

const Answer = z.object({
  items: upTo(
    z.object({
      subject: someText(300),
      kind: z
        .enum([
          "rule",
          "validation",
          "calculation",
          "mapping",
          "field",
          "edge-case",
          "error-handling",
          "enum",
          "navigation",
        ])
        .catch("rule"),
      result: z.enum(["matches", "different", "missing", "only-new"]),
      values: upTo(
        z.object({
          legacy: text(200).nullable().catch(null).default(null),
          current: text(200).nullable().catch(null).default(null),
          at: Ref.default(null),
        }),
        80,
      ).default([]),
      legacy: Ref.default(null),
      current: Ref.default(null),
      legacySays: text(1_000).default(""),
      currentSays: text(1_000).default(""),
      confidence: z.enum(["high", "medium", "low"]).catch("medium"),
      ruleId: z.string().trim().max(60).nullable().catch(null).default(null),
    }),
    150,
  ).default([]),
});

/** The legacy features mapped to each capability, without what the person retired. */
export function legacyByCapability(
  inventory: StudioLegacyModule[],
): Map<string, { mod: StudioLegacyModule; feature: StudioLegacyModule["features"][number] }[]> {
  const out = new Map<
    string,
    { mod: StudioLegacyModule; feature: StudioLegacyModule["features"][number] }[]
  >();
  for (const mod of inventory)
    for (const feature of mod.features) {
      if (!feature.capabilityId || feature.treatment === "retire") continue;
      out.set(feature.capabilityId, [...(out.get(feature.capabilityId) ?? []), { mod, feature }]);
    }
  return out;
}

interface Check {
  id: string;
  /** Built when its turn comes, so planning a large compare never holds up the server. */
  prompt: () => Promise<string>;
  contracts: StudioContract[];
  roots: { current: string; legacy: string };
  units: CodeUnit[];
}

/**
 * One point with an id that stays the same across checks, so a decision on it holds. For a set of
 * values the verdict follows from the values: each old one needs a new one, whatever its name.
 */
export function settleItem(
  capabilityId: string,
  i: z.infer<typeof Answer>["items"][number],
): StudioParityItem {
  const id = createHash("sha1")
    .update(`${capabilityId}|${i.kind}|${i.subject.toLowerCase()}`)
    .digest("hex")
    .slice(0, 16);
  const base = { ...i, id, system: "", contractId: "", searched: null };
  const old = i.values.filter((v) => v.legacy !== null);
  if (i.kind !== "enum" || old.length === 0) return { ...base, values: [] };
  const lost = old.filter((v) => v.current === null);
  return {
    ...base,
    values: i.values.map((v) => ({
      ...v,
      sent: null,
      ok: v.legacy === null || v.current !== null,
    })),
    result: lost.length === 0 ? "matches" : lost.length === old.length ? "missing" : "different",
    currentSays: lost.length
      ? `Nothing in the new app stands for ${lost.map((v) => `"${v.legacy}"`).join(", ")}.`.slice(
          0,
          1_000,
        )
      : i.currentSays,
  };
}

export class StudioParityWork {
  constructor(private readonly studio: StudioService) {}

  /** Check every capability with legacy features mapped to it; 409 while a check runs. */
  run(projectId: string): StudioView {
    if (this.studio.isRunning(projectId, "parity"))
      throw conflict("The parity check is already running", "studio_parity_running");
    // What's left to compare after a run that stopped; everything again once all is compared.
    const doc = this.studio.doc(projectId);
    const withOld = legacyByCapability(readInventory(this.studio.deps.project(projectId).path));
    const left = new Set(
      doc.domains
        .flatMap((d) => d.capabilities)
        .filter(
          (c) =>
            withOld.get(c.id)?.length &&
            doc.parity.find((p) => p.capabilityId === c.id)?.status !== "done",
        )
        .map((c) => c.id),
    );
    const todo = this.plan(projectId, left.size > 0 ? left : null);
    this.studio.runInBackground(projectId, "parity", () => this.checkAll(projectId, todo));
    return this.studio.view(projectId);
  }

  /** Compare some capabilities (or all) and wait for it. */
  async compare(projectId: string, only: Set<string> | null): Promise<void> {
    await this.checkAll(projectId, this.plan(projectId, only));
  }

  /**
   * What to compare, shown as being checked. Everything is compared again each time: where the
   * code on both sides is the same as before, the saved answer is used and no agent is asked.
   */
  private plan(projectId: string, only: Set<string> | null): Check[] {
    const doc = this.studio.doc(projectId);
    const source = doc.sources.find((s) => s.kind === "legacy");
    if (!source) throw conflict("Add the old app first", "studio_no_legacy");
    const project = this.studio.deps.project(projectId).path;
    const root = legacyRoot(project, source.path);
    const byCap = legacyByCapability(readInventory(project));
    const todo = doc.domains.flatMap((d) =>
      d.capabilities.flatMap((c): Check[] => {
        const features = byCap.get(c.id);
        if (!features?.length || (only && !only.has(c.id))) return [];
        const contracts = contractsOf(features, [...doc.changedSystems, ...doc.droppedSystems]);
        return [
          {
            id: c.id,
            prompt: () => this.brief(doc, project, root, d.name, c, features, contracts),
            contracts,
            roots: { current: project, legacy: root },
            units: unitsOf(doc.appProfiles.filter((p) => p.status === "done")),
          },
        ];
      }),
    );
    const at = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({
      ...d,
      parity: [
        ...todo.map(
          (t): StudioParity => ({
            capabilityId: t.id,
            status: "checking",
            startedAt: at,
            finishedAt: null,
            hash: null,
            items: d.parity.find((p) => p.capabilityId === t.id)?.items ?? [],
            error: null,
            steps: null,
          }),
        ),
        ...d.parity.filter((p) => !todo.some((t) => t.id === p.capabilityId)),
      ],
    }));
    return todo;
  }

  private async checkAll(projectId: string, todo: Check[]): Promise<void> {
    await eachLimited(todo, PARITY_LANES, (t) => this.check(projectId, t));
    keepTraces(this.studio, projectId);
  }

  /** One capability; whatever goes wrong with it is told on it, and the rest carry on. */
  private async check(projectId: string, t: Check) {
    try {
      await this.checkOne(projectId, t);
    } catch (error) {
      const finishedAt = this.studio.now().toISOString();
      this.studio.update(projectId, (d) => ({
        ...d,
        parity: d.parity.map((p) =>
          p.capabilityId === t.id
            ? { ...p, status: "failed", finishedAt, error: String(error).slice(0, 500) }
            : p,
        ),
      }));
    }
  }

  private async checkOne(projectId: string, t: Check) {
    // The server answers between capabilities: building a prompt reads code on both sides.
    await new Promise<void>((resolve) => setImmediate(resolve));
    let total = 1 + t.contracts.length;
    let done = 0;
    const step = () =>
      this.studio.update(projectId, (d) => ({
        ...d,
        parity: d.parity.map((p) =>
          p.capabilityId === t.id && p.status === "checking" ? { ...p, steps: { done, total } } : p,
        ),
      }));
    step();
    const asked = await askJson(
      this.studio,
      projectId,
      "studio.parity",
      SYSTEM,
      await t.prompt(),
      Answer,
      { reuse: true },
    );
    done += 1;
    step();
    // Calls to systems that don't change are compared exactly, each on its own.
    const calls: StudioParityItem[][] = t.contracts.map(() => []);
    let error = asked.ok ? "" : asked.error;
    await eachLimited(t.contracts, 3, async (c, i) => {
      const got = await checkContract(this.studio, projectId, t.roots, c, t.units);
      if (got.ok) calls[i] = got.items;
      else error = got.error;
      done += 1;
      step();
    });
    // A point about the file that makes a call repeats what the exact check says about it.
    const callers = new Set(t.contracts.flatMap((c) => (c.code ? [c.code.path] : [])));
    const items = asked.ok
      ? asked.data.items
          .filter((i) => !(i.legacy && callers.has(i.legacy.path)))
          .map((i) => settleItem(t.id, i))
      : [];
    // A point read as missing gets one search of the whole new app before it counts as a gap:
    // it may be done elsewhere than the files this capability was given.
    const missing = items.filter((i) => i.result === "missing" && i.kind !== "enum");
    total += missing.length;
    step();
    await eachLimited(missing, 3, async (i) => {
      const s = await searchNewApp(this.studio, projectId, t.roots.current, t.units, {
        subject: i.subject,
        says: i.legacySays,
      });
      done += 1;
      step();
      if (!s) return;
      const k = items.indexOf(i);
      items[k] = s.found
        ? {
            ...i,
            result: s.same ? "matches" : "different",
            current: s.at ?? i.current,
            currentSays: s.says || i.currentSays,
            searched: "found",
          }
        : { ...i, searched: "not-found" };
    });
    const finishedAt = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({
      ...d,
      parity: d.parity.map((p) =>
        p.capabilityId !== t.id
          ? p
          : error
            ? { ...p, status: "failed", finishedAt, error, steps: null }
            : {
                ...p,
                status: "done",
                finishedAt,
                error: null,
                steps: null,
                items: [...calls.flat(), ...items],
              },
      ),
    }));
  }

  /**
   * Compares left "checking" by a restart, with nothing running them, read as not finished, so
   * they show as not compared and the next compare picks them up.
   */
  settleStopped(projectId: string, doc: StudioDoc): void {
    if (!doc.parity.some((p) => p.status === "checking")) return;
    if (this.studio.anyRunning(projectId, "parity") || this.studio.anyRunning(projectId, "area:"))
      return;
    const finishedAt = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({
      ...d,
      parity: d.parity.map((p) =>
        p.status === "checking"
          ? { ...p, status: "failed", finishedAt, error: "Stopped before it finished" }
          : p,
      ),
    }));
  }

  /** The prompt for one capability. */
  private async brief(
    doc: StudioDoc,
    project: string,
    root: string,
    domain: string,
    cap: StudioCapability,
    features: { mod: StudioLegacyModule; feature: StudioLegacyModule["features"][number] }[],
    contracts: StudioContract[],
  ): Promise<string> {
    const legacy = legacyCode(
      root,
      features.flatMap((f) => f.feature.code.map((r) => r.path)),
    );
    const evidence = doc.evidence.filter(
      (e) => e.capabilityId === cap.id || cap.evidence.includes(e.id),
    );
    const terms = [
      ...searchTerms(cap, evidence),
      ...features.flatMap((f) => f.feature.name.toLowerCase().split(/\W+/)),
    ].filter((t, i, all) => t.length > 3 && all.indexOf(t) === i);
    const units = unitsOf(doc.appProfiles.filter((p) => p.status === "done"));
    // Read a few files at a time, so the server keeps answering; the same lines are found.
    const hits = await searchCodeAsync(project, units, terms.slice(0, 24));
    const current = hits.map((h) => `### ${h.at}\n${h.text}`).join("\n\n");
    const claims = evidence.filter((e) => e.sourceId === STUDIO_CODE_SOURCE).map((e) => e.claim);
    const rules = features.flatMap(({ mod, feature }) => [
      `### ${feature.name} (${mod.module})`,
      feature.summary,
      feature.steps.length ? `How people go through it: ${feature.steps.join(" > ")}` : "",
      ...feature.rules
        .filter((r) => r.status !== "retired")
        .map(
          (r) =>
            `- ${r.id}: ${r.status === "changed" && r.newStatement ? `${r.newStatement} (changed on purpose from: ${r.statement})` : r.statement}`,
        ),
    ]);
    return [
      `Compare an old app with its new version for one thing people do: "${domain} › ${cap.name}". People switch over once the new app does everything that matters here, so find what it does differently or not at all.`,
      "",
      "Look at the business rules, validations, calculations, edge cases, error handling, what a person sees and fills in, and how they get there and move through it. How each app stores its data is its own business: don't compare tables or columns.",
      contracts.length
        ? `What is sent to other systems is checked apart, field by field, so leave it out: ${contracts.map((c) => c.name).join("; ")}.`
        : "",
      "One cause is one point: when a changed limit or a missing piece shows in several places, give it once, where it starts, and say there what follows from it. Leave out differences nobody using the product would notice.",
      "",
      'For each point: "subject" (a short plain name), "kind" (rule, validation, calculation, mapping, field, edge-case, error-handling, enum or navigation), "legacy" and "current" as {"path", "line"} from the code below, "legacySays", "currentSays", "ruleId" (the listed rule it checks, or null) and:',
      '- "result": "matches" (the same outcome for the person), "different" (both do it, with another outcome: say exactly how), "missing" (only the old app does it), "only-new" (worth knowing).',
      '- kind "enum": a fixed set of values, such as statuses or types. The new app may use names of its own, so give "values": for each old value "legacy", the "current" one that means the same (null when none does), and "at" {"path", "line"} where the new code defines or converts it.',
      '- kind "navigation": whether a person can still reach and finish it. Another route to the same outcome matches; a step or a way in they need that is gone is "missing".',
      '- "confidence": "high" when both sides are in the code shown, "medium" when one is inferred, "low" when the new app may do it in code not shown.',
      'A rule marked "changed on purpose" is compared with its new statement.',
      "",
      'Answer as {"items": [{"subject", "kind", "result", "legacy", "current", "legacySays", "currentSays", "confidence", "ruleId", "values": []}]}, what matters most first.',
      "",
      "## The legacy features and their rules",
      ...rules,
      "",
      "## The legacy code",
      legacy || "(none of the legacy files could be read)",
      "",
      "## What the new app's code is known to do",
      ...(claims.length ? claims.map((c) => `- ${c}`) : ["(nothing recorded yet)"]),
      "",
      "## The new app's code that matches this capability",
      current || "(no matching code found in the new app)",
    ].join("\n");
  }
}

/** The legacy files the features name, numbered, capped. */
function legacyCode(root: string, paths: string[]): string {
  const parts: string[] = [];
  let total = 0;
  for (const path of [...new Set(paths)]) {
    const abs = resolve(root, path);
    if (abs !== root && !abs.startsWith(root + sep)) continue;
    const body = readText(abs, LEGACY_FILE_MAX);
    if (!body || total >= LEGACY_TOTAL_MAX) continue;
    parts.push(
      `=== ${path}\n${body
        .split("\n")
        .map((l, i) => `${i + 1}: ${l}`)
        .join("\n")}`,
    );
    total += body.length;
  }
  return parts.join("\n\n");
}
