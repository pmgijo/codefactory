import { createHash } from "node:crypto";
import { resolve, sep } from "node:path";
import {
  STUDIO_CODE_SOURCE,
  type StudioCapability,
  type StudioDoc,
  type StudioLegacyModule,
  type StudioParity,
  type StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { conflict } from "../errors";
import { askJson, eachLimited } from "./ask";
import { searchCode, searchTerms, unitsOf } from "./code-index";
import { legacyRoot, readInventory } from "./legacy-files";
import { someText, text, upTo } from "./lenient";
import { readText } from "./material";
import type { StudioService } from "./studio-service";

/**
 * The parity check: for each capability the legacy app's features are mapped to, one agent reads
 * the legacy code for those features and the new app's code for the capability, and compares
 * them rule by rule and field by field. Each point is Matches, Different, Missing (only the
 * legacy app does it) or Only in new, with where each side does it and how sure the agent is.
 * Results are kept per capability with a hash of both sides, so checking again skips a capability
 * where neither changed. Retired features and rules are left out.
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
          "contract",
        ])
        .catch("rule"),
      result: z.enum(["matches", "different", "missing", "only-new"]),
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

export class StudioParityWork {
  constructor(private readonly studio: StudioService) {}

  /** Check every capability with legacy features mapped to it; 409 while a check runs. */
  run(projectId: string): StudioView {
    const doc = this.studio.doc(projectId);
    const source = doc.sources.find((s) => s.kind === "legacy");
    if (!source) throw conflict("Add the legacy app first", "studio_no_legacy");
    if (this.studio.isRunning(projectId, "parity"))
      throw conflict("The parity check is already running", "studio_parity_running");
    const project = this.studio.deps.project(projectId).path;
    const root = legacyRoot(project, source.path);
    const byCap = legacyByCapability(readInventory(project));
    const caps = doc.domains.flatMap((d) => d.capabilities.map((c) => ({ d: d.name, c })));
    const todo = caps.flatMap(({ d, c }) => {
      const features = byCap.get(c.id);
      if (!features?.length) return [];
      const brief = this.brief(doc, project, root, d, c, features);
      const last = doc.parity.find((p) => p.capabilityId === c.id);
      if (last?.status === "done" && last.hash === brief.hash) return [];
      return [{ id: c.id, ...brief }];
    });
    if (todo.length === 0) return this.studio.view(projectId);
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
          }),
        ),
        ...d.parity.filter((p) => !todo.some((t) => t.id === p.capabilityId)),
      ],
    }));
    this.studio.runInBackground(projectId, "parity", () =>
      eachLimited(todo, PARITY_LANES, (t) => this.check(projectId, t.id, t.prompt, t.hash)),
    );
    return this.studio.view(projectId);
  }

  private async check(projectId: string, capabilityId: string, prompt: string, hash: string) {
    const asked = await askJson(this.studio, projectId, "studio.parity", SYSTEM, prompt, Answer);
    const finishedAt = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({
      ...d,
      parity: d.parity.map((p) =>
        p.capabilityId !== capabilityId
          ? p
          : asked.ok
            ? {
                ...p,
                status: "done",
                finishedAt,
                hash,
                error: null,
                items: asked.data.items.map((i) => ({
                  ...i,
                  // Stable across checks, so a decision on a point holds when it comes back.
                  id: createHash("sha1")
                    .update(`${capabilityId}|${i.kind}|${i.subject.toLowerCase()}`)
                    .digest("hex")
                    .slice(0, 16),
                })),
              }
            : { ...p, status: "failed", finishedAt, error: asked.error },
      ),
    }));
  }

  /** The prompt for one capability, and a hash of what it compares. */
  private brief(
    doc: StudioDoc,
    project: string,
    root: string,
    domain: string,
    cap: StudioCapability,
    features: { mod: StudioLegacyModule; feature: StudioLegacyModule["features"][number] }[],
  ): { prompt: string; hash: string } {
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
    const hits = searchCode(project, units, terms.slice(0, 24));
    const current = hits.map((h) => `### ${h.at}\n${h.text}`).join("\n\n");
    const claims = evidence.filter((e) => e.sourceId === STUDIO_CODE_SOURCE).map((e) => e.claim);
    const rules = features.flatMap(({ mod, feature }) => [
      `### ${feature.name} (${mod.module})`,
      feature.summary,
      ...feature.rules
        .filter((r) => r.status !== "retired")
        .map(
          (r) =>
            `- ${r.id}: ${r.status === "changed" && r.newStatement ? `${r.newStatement} (changed on purpose from: ${r.statement})` : r.statement}`,
        ),
      ...mod.contracts
        .filter((k) => feature.contractIds.includes(k.id))
        .map(
          (k) =>
            `- Contract ${k.id} ${k.name} → ${k.target}: ${k.fields.map((f) => `${f.name}${f.mapsFrom ? ` (from ${f.mapsFrom})` : ""}`).join(", ")}`,
        ),
    ]);
    const prompt = [
      `Compare the legacy app with the new app for the capability "${domain} › ${cap.name}".`,
      "",
      "Go through the legacy code below rule by rule and field by field: business rules, validations, calculations, data fields and mappings, edge cases, error handling, and calls to other systems. For each, find what the new app's code does and say:",
      '- "matches": the new code does the same.',
      '- "different": both do it, but differently (a different limit, mapping, rounding, message, order, default or condition). Say exactly how in "legacySays" and "currentSays".',
      '- "missing": the legacy app does it and the new code shown does not.',
      '- "only-new": the new app does something here the legacy app did not, worth knowing.',
      'For each point give "subject" (a short plain name, such as "Minimum deposit check"), "kind", "result", "legacy" and "current" as {"path", "line"} from the headings below (null for the side that has none), "legacySays", "currentSays", "confidence" and "ruleId" (the listed rule it checks, or null).',
      '"confidence" is "high" when both sides are in the code shown, "medium" when one side is inferred, "low" when the new app may do it in code not shown here. Never call something missing with high confidence unless the new code shown clearly covers this area without it.',
      'A rule marked "changed on purpose" is expected to differ: compare with its new statement.',
      "",
      'Answer as {"items": [...]}, at most 150 points, the ones that matter most first.',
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
    return { prompt, hash: createHash("sha1").update(prompt).digest("hex") };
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
