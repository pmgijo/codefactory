import { resolve, sep } from "node:path";
import type { StudioContract, StudioDoc, StudioParity, StudioView } from "@codefactory/contracts";
import { conflict } from "../errors";
import { inUnit } from "./job-dials";

export { legacyByCapability, settleItem } from "./parity-answer";

import type { CodeUnit } from "./code-index";
import { checkContract, contractsOf } from "./downstream";
import { legacyRoot, readInventory } from "./legacy-files";
import { businessRules, tagRuleKinds, unmapNonProduct } from "./legacy-kinds";
import { readText } from "./material";
import { legacyByCapability } from "./parity-answer";
import { chunkBrief } from "./parity-brief";
import { compareChunk } from "./parity-chunk-check";
import { type Chunk, chunksOf } from "./parity-chunks";
import { searchScope } from "./parity-new-side";
import {
  askAgain,
  eachDialed,
  eachPaced,
  gaveUpWhy,
  isThrottle,
  PACE_MAX,
  Pace,
} from "./parity-pace";
import { checkSavedEvidence, findReasons } from "./parity-reasons";
import {
  type CheckKey,
  type CheckOutcome,
  type CompareMode,
  checksToRun,
  chunkKey,
  contractKey,
  inParts,
  keepCheck,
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
 * checking again asks only where either side changed. Retired features and rules are left out,
 * and so is what is no product (test modules and test-like features, taken off their
 * capabilities first); of each feature, only its business rules are compared (`legacy-kinds.ts`).
 */

/** Capabilities checked at the same time. */

export interface Check {
  id: string;
  /** The parts of its old code and rules, cut when its turn comes. */
  chunks: () => Chunk[];
  /** Built when its turn comes, so planning a large compare never holds up the server. */
  prompt: (chunk: Chunk, all: Chunk[]) => Promise<string>;
  contracts: StudioContract[];
  roots: { current: string; legacy: string };
  units: CodeUnit[];
  /** The capability's own modules of the new app, searched first (`searchScope`). */
  prefer: string[];
}

export class StudioParityWork {
  /** Runs stopped by the person: their late answers are dropped, never written. */
  private readonly cancelled = new Set<string>();
  /** The batch the background compare is on, per project, so Stop knows what to put back. */
  private readonly background = new Map<string, string>();
  /** Projects whose missing failure reasons were looked up in the history already. */
  private readonly reasonsLooked = new Set<string>();
  /** How many parts are asked at once, shared by every capability: the provider's limit. */
  /** The running compare's dial (lanes, calls and providers), while it runs. */
  private dialed: ReturnType<StudioService["dials"]["start"]> | undefined;
  /** Calls at once across the compare: the spread providers' numbers together, else the default. */
  private readonly pace = new Pace(() => this.dialed?.calls() || PACE_MAX);

  /** Capabilities being compared right now, across projects: for the server's memory log. */
  comparing = 0;

  constructor(private readonly studio: StudioService) {}

  /**
   * Compare in the background; 409 while a compare runs. With a capability whose compare failed,
   * only the checks that failed are asked again, first, and then the rest that isn't compared
   * yet. Otherwise what isn't compared yet is compared (everything again once all is). The run
   * stops at the first capability that fails, and says why. `retry` asks only the capabilities
   * with a failed check (and sorts only their rules). `recompare` (a capability's id, or
   * "all") is the person's Recompare: every check of it asked again, saved answers or not.
   */
  run(
    projectId: string,
    recompare: string | null = null,
    /** The person's Retry: only the capabilities with a failed check, nothing else. */
    retry = false,
  ): StudioView {
    if (this.studio.isRunning(projectId, "parity"))
      throw conflict("The parity check is already running", "studio_parity_running");
    const doc = this.studio.doc(projectId);
    const path = this.studio.deps.project(projectId).path;
    // Non-product features come off their capabilities before anything is counted.
    unmapNonProduct(path);
    const withOld = legacyByCapability(readInventory(path));
    const caps = doc.domains
      .flatMap((d) => d.capabilities)
      .filter((c) => withOld.get(c.id)?.length);
    // A failure kept for a capability with no old features left to compare (all of them retired,
    // not applicable, no product or placed elsewhere since) can't be retried: it goes.
    const live = new Set(caps.map((c) => c.id));
    if (
      doc.parity.some(
        (p) => !live.has(p.capabilityId) && p.failed.length && p.status !== "checking",
      )
    )
      this.studio.update(projectId, (d) => ({
        ...d,
        parity: d.parity.filter(
          (p) => live.has(p.capabilityId) || !p.failed.length || p.status === "checking",
        ),
      }));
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
      : retry && failing.size > 0
        ? failing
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
      await this.prepare(projectId, path, new Set(ordered.map((o) => o.t.id)), run);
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
   * Compare some capabilities (or all) and wait for it; checks that failed are left be. Every
   * capability is tried; when any couldn't finish, the caller is told which and why.
   */
  async compare(projectId: string, only: Set<string> | null): Promise<void> {
    const path = this.studio.deps.project(projectId).path;
    unmapNonProduct(path);
    const { todo, at } = this.plan(projectId, only);
    await this.prepare(projectId, path, new Set(todo.map((t) => t.id)), `${projectId}:${at}`);
    const failed = await this.checkAll(
      projectId,
      todo.map((t) => ({ t, mode: "skip-failed" as const })),
      `${projectId}:${at}`,
    );
    if (failed) throw new Error(failed);
  }

  /**
   * Before the first capability: the old rules of the batch not told apart yet get their kind,
   * so the rules expected to change are left out. Each batch is saved as it is answered, and how
   * far it has got shows on the page (`parityPrep`), cleared however it ends. A failed sorting
   * leaves the rules in the compare.
   */
  private async prepare(projectId: string, path: string, ids: Set<string>, run: string) {
    const startedAt = this.studio.now().toISOString();
    const show = (p: { done: number; total: number } | null) =>
      this.studio.update(projectId, (d) => ({
        ...d,
        parityPrep: p ? { step: "tagging" as const, ...p, startedAt } : null,
      }));
    show({ done: 0, total: 0 });
    try {
      // One saved write per answered batch at most; none once the run is stopped.
      await tagRuleKinds(this.studio, projectId, path, ids, (p) => {
        if (!this.cancelled.has(run)) show(p.total > 0 ? p : null);
      });
    } catch {
      // The rules stay in the compare, untagged.
    } finally {
      show(null);
    }
  }

  /** Capabilities of the batch `at` still marked as being checked go back to how they were. */
  private putBack(projectId: string, at: string) {
    const now = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({
      ...d,
      parityPrep: null,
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
            // Cut when its turn comes, from the inventory as it is then (its rules' kinds tagged).
            chunks: () => {
              const now = legacyByCapability(readInventory(project)).get(c.id) ?? features;
              return partsToCompare(chunksOf(withRules(now), (path) => readLegacy(root, path)));
            },
            prompt: (chunk, all) => chunkBrief(doc, project, d.name, c, chunk, all, contracts),
            contracts,
            roots: { current: project, legacy: root },
            ...searchScope(doc, c),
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
            covered: was?.covered ?? [],
            same: was?.same ?? [],
            before: was?.status === "checking" ? was.before : (was?.status ?? null),
            steps: null,
            provider: null,
          };
        }),
        ...d.parity.filter((p) => !todo.some((t) => t.id === p.capabilityId)),
      ],
    }));
    return { todo, at };
  }

  /**
   * Compare the capabilities in order, a few at a time. One that fails doesn't stop the run: its
   * failed checks are kept on it for Retry and the rest go on, so a night's run isn't lost to one
   * dropped connection. Answers what couldn't finish, or null when all passed.
   */
  private async checkAll(
    projectId: string,
    todo: { t: Check; mode: CompareMode }[],
    run: string,
  ): Promise<string | null> {
    const failed: string[] = [];
    const dialed = this.studio.dials.start(projectId, "compare");
    this.dialed = dialed;
    dialed.listen(() => this.pace.retune());
    this.pace.retune();
    await eachDialed(
      todo,
      dialed.lanes,
      async ({ t, mode }) => {
        if (this.cancelled.has(run)) return;
        // Its calls stay on one provider, so that provider's prompt cache stays warm; it is given
        // that provider now, so its row shows it before its first call.
        dialed.assign(`compare:${t.id}`);
        this.comparing += 1;
        try {
          const why = await inUnit(`compare:${t.id}`, () => this.check(projectId, t, mode, run));
          if (why) failed.push(why);
        } finally {
          this.comparing -= 1;
        }
      },
      dialed.listen,
    );
    dialed.end();
    if (this.dialed === dialed) this.dialed = undefined;
    const cancelled = this.cancelled.delete(run);
    if (!cancelled) keepTraces(this.studio, projectId);
    const first = failed[0];
    if (!first) return null;
    return failed.length === 1
      ? first
      : `${first} ${failed.length - 1} more couldn't finish either; retry them on the Gap analysis page.`;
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
    // Cutting reads the old files: the server answers first.
    await new Promise<void>((resolve) => setImmediate(resolve));
    const chunks = t.chunks();
    const keys: CheckKey[] = [
      ...t.contracts.map((c) => ({ key: contractKey(c.id), name: c.name })),
      ...chunks.map((c) => ({
        key: chunkKey(c.n),
        name:
          chunks.length > 1
            ? `The business rules, part ${c.n + 1} of ${chunks.length}`
            : "The business rules",
        rules: c.rules.map((r) => r.id),
      })),
    ];
    const prev = this.studio.doc(projectId).parity.find((p) => p.capabilityId === t.id);
    const ask = checksToRun(inParts(prev?.failed ?? [], keys), keys, mode);
    const outcomes = new Map<string, CheckOutcome>();
    try {
      await this.checkOne(projectId, t, chunks, keys, ask, outcomes, run, mode === "fresh");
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
    return `"${name}" couldn't finish (${first.name}: ${first.error}). Retry it on the Gap analysis page.`;
  }

  private async checkOne(
    projectId: string,
    t: Check,
    chunks: Chunk[],
    keys: CheckKey[],
    ask: Set<string>,
    outcomes: Map<string, CheckOutcome>,
    run: string,
    fresh: boolean,
  ) {
    // Each check that finishes is saved straight away, so a restart keeps it and the map shows it.
    const keep = (key: string, got: CheckOutcome) => {
      outcomes.set(key, got);
      const check = keys.find((k) => k.key === key);
      if (got.ok && check) this.write(projectId, run, t.id, (p) => keepCheck(p, check, got));
    };
    // Each part counts twice, its compare and its confirm, so the total never moves.
    const total = ask.size + chunks.filter((c) => ask.has(chunkKey(c.n))).length;
    let done = 0;
    const ticks = new Map<number, number>();
    // How far it has got, saved at most every few seconds: each save writes the whole record.
    let saidAt = 0;
    const step = () => {
      const now = Date.now();
      if (done > 0 && done < total && now - saidAt < STEP_EVERY_MS) return;
      saidAt = now;
      this.write(projectId, run, t.id, (p) => ({
        ...p,
        steps: { done, total },
        provider: this.dialed?.providerOf(`compare:${t.id}`) ?? null,
      }));
    };
    step();
    // Calls to systems that don't change are compared exactly, each on its own.
    const calls = t.contracts.filter((c) => ask.has(contractKey(c.id)));
    // As many at once as the provider allows: a throttled call waits and is asked again.
    const stopped = () => this.cancelled.has(run);
    // When each part was first throttled: after 3 minutes of every provider refusing it, it fails.
    const throttledSince = new Map<string, number>();
    const waitMore = (key: string, error: string) => {
      if (askAgain(throttledSince, key, this.studio.now().getTime())) return true;
      keep(key, { ok: false, error: gaveUpWhy(error) });
      return false;
    };
    await eachPaced(calls, this.pace, stopped, async (c) => {
      const got = await checkContract(
        this.studio,
        projectId,
        t.roots,
        c,
        t.units,
        undefined,
        fresh,
      );
      if (!got.ok && isThrottle(got.error) && waitMore(contractKey(c.id), got.error)) return true;
      if (got.ok || !isThrottle(got.error))
        keep(contractKey(c.id), got.ok ? { ok: true, items: got.items } : got);
      done += 1;
      step();
      return false;
    });
    // Each part of the old code with its rules is compared on its own, as many at once as allowed.
    const parts = chunks.filter((c) => ask.has(chunkKey(c.n)));
    await eachPaced(parts, this.pace, stopped, async (chunk) => {
      let got: CheckOutcome;
      try {
        got = await compareChunk(this.studio, projectId, t, chunk, chunks, stopped, fresh, () => {
          // A part asked again after a throttle doesn't count its steps twice.
          const n = ticks.get(chunk.n) ?? 0;
          if (n >= 2) return;
          ticks.set(chunk.n, n + 1);
          done += 1;
          step();
        });
      } catch (error) {
        got = { ok: false, error: String(error) };
      }
      // Throttled is not failed: the part is asked again once the provider lets it.
      if (!got.ok && isThrottle(got.error)) return waitMore(chunkKey(chunk.n), got.error);
      keep(chunkKey(chunk.n), got);
      return false;
    });
  }

  /**
   * Compares left "checking" by a restart, with nothing running them, go back to how they were
   * before the run, and a compare of what was left starts again by itself; then any failure kept
   * without its reason gets it from the history.
   */
  settleStopped(projectId: string, doc: StudioDoc): void {
    if (doc.parity.some((p) => p.status === "checking")) {
      if (this.studio.anyRunning(projectId, "parity") || this.studio.anyRunning(projectId, "area:"))
        return;
      const at = this.studio.now().toISOString();
      this.studio.update(projectId, (d) => ({
        ...d,
        parityPrep: null,
        parity: d.parity.map((p) => restoreStopped(p, at)),
      }));
      // Stopped by a restart, not by a person (Stop leaves nothing "checking"): a compare of what
      // was left carries on by itself, its finished checks coming back from saved answers. A
      // recompare of capabilities already compared is not started again.
      if (doc.parity.some((p) => p.status === "checking" && p.before !== "done"))
        setImmediate(() => {
          try {
            this.run(projectId);
          } catch (error) {
            this.studio.deps.log?.(
              `studio: resuming the compare for ${projectId}: ${String(error)}`,
            );
          }
        });
    } else if (doc.parityPrep && !this.studio.anyRunning(projectId, "parity"))
      // Left by a restart with no compare running.
      this.studio.update(projectId, (d) => ({ ...d, parityPrep: null }));
    if (!this.reasonsLooked.has(projectId)) {
      this.reasonsLooked.add(projectId);
      this.studio.runInBackground(projectId, "parity-reasons", async () => {
        await findReasons(this.studio, projectId);
        await checkSavedEvidence(this.studio, projectId);
      });
    }
  }
}

/** How often a capability's progress is saved while it is compared. */
const STEP_EVERY_MS = 5_000;

type Features = NonNullable<
  ReturnType<typeof legacyByCapability> extends Map<string, infer F> ? F : never
>;

/** A capability's features with only the rules the compare weighs (not expected to change). */
export function withRules(features: Features): Features {
  return features.map((f) => ({
    ...f,
    feature: { ...f.feature, rules: businessRules(f.feature.rules) },
  }));
}

/**
 * Only the parts that hold rules, numbered again, so no call is spent on code with nothing to
 * check; all of them when the capability has no rules at all.
 */
export function partsToCompare(chunks: Chunk[]): Chunk[] {
  const withRule = chunks.filter((c) => c.rules.length > 0);
  return withRule.length === 0 ? chunks : withRule.map((c, n) => ({ ...c, n }));
}

/** An old file's whole text, or "" when it isn't in the old app's folder or can't be read. */
function readLegacy(root: string, path: string): string {
  const abs = resolve(root, path);
  if (abs !== root && !abs.startsWith(root + sep)) return "";
  return readText(abs, 2_000_000) ?? "";
}
