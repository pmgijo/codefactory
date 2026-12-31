import { createHash } from "node:crypto";
import type {
  StudioContract,
  StudioDoc,
  StudioLegacyModule,
  StudioParity,
  StudioParityItem,
  StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { conflict } from "../errors";
import { askJson, eachLimited } from "./ask";
import { type CodeUnit, unitsOf } from "./code-index";
import { checkContract, contractsOf } from "./downstream";
import { legacyRoot, readInventory } from "./legacy-files";
import { someText, text, upTo } from "./lenient";
import { searchNewApp } from "./new-app-search";
import { parityBrief } from "./parity-brief";
import { findReasons } from "./parity-reasons";
import {
  type CheckKey,
  type CheckOutcome,
  type CompareMode,
  checksToRun,
  contractKey,
  MAIN,
  restoreStopped,
  settleTry,
} from "./parity-result";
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
  /** Runs stopped by the person: their late answers are dropped, never written. */
  private readonly cancelled = new Set<string>();
  /** The batch the background compare is on, per project, so Stop knows what to put back. */
  private readonly background = new Map<string, string>();
  /** Projects whose missing failure reasons were looked up in the history already. */
  private readonly reasonsLooked = new Set<string>();

  constructor(private readonly studio: StudioService) {}

  /**
   * Compare in the background; 409 while a compare runs. With a capability whose compare failed,
   * only the checks that failed are asked again, first, and then the rest that isn't compared
   * yet. Otherwise what isn't compared yet is compared (everything again once all is). The run
   * stops at the first capability that fails, and says why. `recompare` (a capability's id, or
   * "all") is the person's Recompare: every check of it asked again, saved answers or not.
   */
  run(projectId: string, recompare: string | null = null): StudioView {
    if (this.studio.isRunning(projectId, "parity"))
      throw conflict("The parity check is already running", "studio_parity_running");
    const doc = this.studio.doc(projectId);
    const withOld = legacyByCapability(readInventory(this.studio.deps.project(projectId).path));
    const caps = doc.domains
      .flatMap((d) => d.capabilities)
      .filter((c) => withOld.get(c.id)?.length);
    const entry = (id: string) => doc.parity.find((p) => p.capabilityId === id);
    const failing = new Set(caps.filter((c) => entry(c.id)?.failed.length).map((c) => c.id));
    const left = caps.filter((c) => {
      const p = entry(c.id);
      return !p || (p.status !== "done" && p.failed.length === 0);
    });
    if (recompare && recompare !== "all" && !caps.some((c) => c.id === recompare))
      throw conflict("That capability has no old features to compare", "studio_parity_nothing");
    const only = recompare
      ? recompare === "all"
        ? null
        : new Set([recompare])
      : failing.size + left.length > 0
        ? new Set([...failing, ...left.map((c) => c.id)])
        : null;
    const { todo, at } = this.plan(projectId, only);
    // The failed ones first: the rest waits for them to pass.
    const ordered = recompare
      ? todo.map((t) => ({ t, mode: "fresh" as const }))
      : [
          ...todo
            .filter((t) => failing.has(t.id))
            .map((t) => ({ t, mode: "only-failed" as const })),
          ...todo
            .filter((t) => !failing.has(t.id))
            .map((t) => ({ t, mode: "skip-failed" as const })),
        ];
    const run = `${projectId}:${at}`;
    this.background.set(projectId, at);
    this.studio.runInBackground(projectId, "parity", async () => {
      await this.checkAll(projectId, ordered, run);
    });
    return this.studio.view(projectId);
  }

  /**
   * Stop the background compare: what finished stays, and each capability still being checked
   * goes back to how it was. Its finished asks are saved, so continuing later costs nothing for
   * them.
   */
  stop(projectId: string): StudioView {
    const at = this.background.get(projectId);
    if (!at || !this.studio.isRunning(projectId, "parity")) return this.studio.view(projectId);
    this.cancelled.add(`${projectId}:${at}`);
    this.studio.cancelJob(projectId, "parity");
    this.putBack(projectId, at);
    return this.studio.view(projectId);
  }

  /**
   * Compare some capabilities (or all) and wait for it; checks that failed are left be. A
   * capability that fails stops the compare, and the caller is told which and why.
   */
  async compare(projectId: string, only: Set<string> | null): Promise<void> {
    const { todo, at } = this.plan(projectId, only);
    const failed = await this.checkAll(
      projectId,
      todo.map((t) => ({ t, mode: "skip-failed" as const })),
      `${projectId}:${at}`,
    );
    if (failed) throw new Error(failed);
  }

  /** Capabilities of the batch `at` still marked as being checked go back to how they were. */
  private putBack(projectId: string, at: string) {
    const now = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({
      ...d,
      parity: d.parity.map((p) => (p.startedAt === at ? restoreStopped(p, now) : p)),
    }));
  }

  /**
   * What to compare, shown as being checked. Where the code on both sides is the same as before,
   * the saved answer is used and no agent is asked. The points, the failures and the status
   * before the run are kept on each entry until its result replaces them.
   */
  private plan(projectId: string, only: Set<string> | null): { todo: Check[]; at: string } {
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
            prompt: () => parityBrief(doc, project, root, d.name, c, features, contracts),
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
        ...todo.map((t): StudioParity => {
          const was = d.parity.find((p) => p.capabilityId === t.id);
          return {
            capabilityId: t.id,
            status: "checking",
            startedAt: at,
            finishedAt: was?.finishedAt ?? null,
            hash: was?.hash ?? null,
            items: was?.items ?? [],
            error: was?.error ?? null,
            failed: was?.failed ?? [],
            before: was?.status === "checking" ? was.before : (was?.status ?? null),
            steps: null,
          };
        }),
        ...d.parity.filter((p) => !todo.some((t) => t.id === p.capabilityId)),
      ],
    }));
    return { todo, at };
  }

  /**
   * Compare the capabilities in order, a few at a time. The first that fails stops the run: no
   * more are started, the ones already being checked finish and are saved, and the ones never
   * started go back to how they were. Answers why it stopped, or null when all passed.
   */
  private async checkAll(
    projectId: string,
    todo: { t: Check; mode: CompareMode }[],
    run: string,
  ): Promise<string | null> {
    let stopped: string | null = null;
    await eachLimited(todo, PARITY_LANES, async ({ t, mode }) => {
      if (stopped || this.cancelled.has(run)) return;
      const why = await this.check(projectId, t, mode, run);
      if (why && !stopped) stopped = why;
    });
    const cancelled = this.cancelled.delete(run);
    if (!cancelled) {
      if (stopped) this.putBack(projectId, run.slice(projectId.length + 1));
      keepTraces(this.studio, projectId);
    }
    return stopped;
  }

  /** Change the entry of `id` in this run, unless the run was stopped. */
  private write(
    projectId: string,
    run: string,
    id: string,
    change: (p: StudioParity) => StudioParity,
  ) {
    if (this.cancelled.has(run)) return;
    const at = run.slice(projectId.length + 1);
    this.studio.update(projectId, (d) => ({
      ...d,
      parity: d.parity.map((p) =>
        p.capabilityId === id && p.startedAt === at && p.status === "checking" ? change(p) : p,
      ),
    }));
  }

  /** One capability; whatever goes wrong with it is told on it. Answers why it failed, or null. */
  private async check(
    projectId: string,
    t: Check,
    mode: CompareMode,
    run: string,
  ): Promise<string | null> {
    if (this.cancelled.has(run)) return null;
    const keys: CheckKey[] = [
      ...t.contracts.map((c) => ({ key: contractKey(c.id), name: c.name })),
      { key: MAIN, name: "The business rules" },
    ];
    const prev = this.studio.doc(projectId).parity.find((p) => p.capabilityId === t.id);
    const ask = checksToRun(prev?.failed ?? [], keys, mode);
    const outcomes = new Map<string, CheckOutcome>();
    try {
      await this.checkOne(projectId, t, ask, outcomes, run, mode === "fresh");
    } catch (error) {
      for (const k of ask)
        if (!outcomes.has(k)) outcomes.set(k, { ok: false, error: String(error) });
    }
    const finishedAt = this.studio.now().toISOString();
    let failed: StudioParity["failed"] = [];
    this.write(projectId, run, t.id, (p) => {
      const next = settleTry(p, keys, outcomes, finishedAt);
      failed = next.failed;
      return next;
    });
    const first = failed[0];
    if (!first) return null;
    const name =
      this.studio
        .doc(projectId)
        .domains.flatMap((d) => d.capabilities)
        .find((c) => c.id === t.id)?.name ?? t.id;
    return `The compare stopped: "${name}" couldn't finish (${first.name}: ${first.error}). Retry it on the Gap analysis page.`;
  }

  private async checkOne(
    projectId: string,
    t: Check,
    ask: Set<string>,
    outcomes: Map<string, CheckOutcome>,
    run: string,
    fresh: boolean,
  ) {
    // The server answers between capabilities: building a prompt reads code on both sides.
    await new Promise<void>((resolve) => setImmediate(resolve));
    let total = ask.size;
    let done = 0;
    const step = () => this.write(projectId, run, t.id, (p) => ({ ...p, steps: { done, total } }));
    step();
    // Calls to systems that don't change are compared exactly, each on its own.
    const calls = t.contracts.filter((c) => ask.has(contractKey(c.id)));
    await eachLimited(calls, 3, async (c) => {
      if (this.cancelled.has(run)) return;
      const got = await checkContract(
        this.studio,
        projectId,
        t.roots,
        c,
        t.units,
        undefined,
        fresh,
      );
      outcomes.set(contractKey(c.id), got.ok ? { ok: true, items: got.items } : got);
      done += 1;
      step();
    });
    if (!ask.has(MAIN) || this.cancelled.has(run)) return;
    const asked = await askJson(
      this.studio,
      projectId,
      "studio.parity",
      SYSTEM,
      await t.prompt(),
      Answer,
      { reuse: true, fresh },
    );
    done += 1;
    step();
    if (!asked.ok) {
      outcomes.set(MAIN, { ok: false, error: asked.error });
      return;
    }
    // A point about the file that makes a call repeats what the exact check says about it.
    const callers = new Set(t.contracts.flatMap((c) => (c.code ? [c.code.path] : [])));
    const items = asked.data.items
      .filter((i) => !(i.legacy && callers.has(i.legacy.path)))
      .map((i) => settleItem(t.id, i));
    // A point read as missing gets one search of the whole new app before it counts as a gap:
    // it may be done elsewhere than the files this capability was given.
    const missing = items.filter((i) => i.result === "missing" && i.kind !== "enum");
    total += missing.length;
    step();
    await eachLimited(missing, 3, async (i) => {
      if (this.cancelled.has(run)) return;
      const s = await searchNewApp(
        this.studio,
        projectId,
        t.roots.current,
        t.units,
        { subject: i.subject, says: i.legacySays },
        fresh,
      );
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
    outcomes.set(MAIN, { ok: true, items });
  }

  /**
   * Compares left "checking" by a restart, with nothing running them, go back to how they were
   * before the run; then any failure kept without its reason gets it from the history.
   */
  settleStopped(projectId: string, doc: StudioDoc): void {
    if (doc.parity.some((p) => p.status === "checking")) {
      if (this.studio.anyRunning(projectId, "parity") || this.studio.anyRunning(projectId, "area:"))
        return;
      const at = this.studio.now().toISOString();
      this.studio.update(projectId, (d) => ({
        ...d,
        parity: d.parity.map((p) => restoreStopped(p, at)),
      }));
    }
    if (!this.reasonsLooked.has(projectId)) {
      this.reasonsLooked.add(projectId);
      this.studio.runInBackground(projectId, "parity-reasons", () =>
        findReasons(this.studio, projectId),
      );
    }
  }
}
