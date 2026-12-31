import { resolve, sep } from "node:path";
import type { StudioContract, StudioDoc, StudioParity, StudioView } from "@codefactory/contracts";
import { conflict } from "../errors";

export { legacyByCapability, settleItem } from "./parity-answer";

import { askJson, eachLimited } from "./ask";
import { type CodeUnit, unitsOf } from "./code-index";
import { checkContract, contractsOf } from "./downstream";
import { legacyRoot, readInventory } from "./legacy-files";
import { readText } from "./material";
import { searchNewApp, searchOldApp } from "./new-app-search";
import { Answer, legacyByCapability, settleItem } from "./parity-answer";
import { chunkBrief } from "./parity-brief";
import { type Chunk, chunksOf } from "./parity-chunks";
import { withEvidence } from "./parity-evidence";
import { checkSavedEvidence, findReasons } from "./parity-reasons";
import {
  type CheckKey,
  type CheckOutcome,
  type CompareMode,
  checksToRun,
  chunkKey,
  contractKey,
  inParts,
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

interface Check {
  id: string;
  /** The parts of its old code and rules, cut when its turn comes. */
  chunks: () => Chunk[];
  /** Built when its turn comes, so planning a large compare never holds up the server. */
  prompt: (chunk: Chunk, all: Chunk[]) => Promise<string>;
  contracts: StudioContract[];
  roots: { current: string; legacy: string };
  units: CodeUnit[];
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
            chunks: () => chunksOf(features, (path) => readLegacy(root, path)),
            prompt: (chunk, all) => chunkBrief(doc, project, d.name, c, chunk, all, contracts),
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
            covered: was?.covered ?? [],
            same: was?.same ?? [],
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
      await this.checkOne(projectId, t, chunks, ask, outcomes, run, mode === "fresh");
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
    chunks: Chunk[],
    ask: Set<string>,
    outcomes: Map<string, CheckOutcome>,
    run: string,
    fresh: boolean,
  ) {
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
    // Each part of the old code with its rules is compared on its own, two at a time.
    const parts = chunks.filter((c) => ask.has(chunkKey(c.n)));
    await eachLimited(parts, 2, async (chunk) => {
      if (this.cancelled.has(run)) return;
      try {
        outcomes.set(
          chunkKey(chunk.n),
          await this.checkChunk(
            projectId,
            t,
            chunk,
            chunks,
            run,
            fresh,
            (more) => {
              total += more;
              step();
            },
            () => {
              done += 1;
              step();
            },
          ),
        );
      } catch (error) {
        outcomes.set(chunkKey(chunk.n), { ok: false, error: String(error) });
      }
    });
  }

  /** One part of a capability's business rules: its points, and the rules said to be the same. */
  private async checkChunk(
    projectId: string,
    t: Check,
    chunk: Chunk,
    chunks: Chunk[],
    run: string,
    fresh: boolean,
    more: (n: number) => void,
    tick: () => void,
  ): Promise<CheckOutcome> {
    const asked = await askJson(
      this.studio,
      projectId,
      "studio.parity",
      SYSTEM,
      await t.prompt(chunk, chunks),
      Answer,
      { reuse: true, fresh },
    );
    tick();
    if (!asked.ok) return { ok: false, error: asked.error };
    const mine = new Set(chunk.rules.map((r) => r.id));
    // A point about the file that makes a call repeats what the exact check says about it.
    const callers = new Set(t.contracts.flatMap((c) => (c.code ? [c.code.path] : [])));
    const items = asked.data.items
      .filter((i) => !(i.legacy && callers.has(i.legacy.path)))
      .map((i) => ({
        ...settleItem(t.id, i),
        // A rule of another part isn't this part's to judge.
        ruleId: i.ruleId && (mine.has(i.ruleId) || chunks.length === 1) ? i.ruleId : null,
        chunk: chunk.n,
      }));
    // A point read as missing gets one search of the whole new app before it counts as a gap:
    // it may be done elsewhere than the files this part was given. One read as only in the new
    // app gets one of the whole old app, which may do it in code the compare wasn't given.
    const missing = items.filter((i) => i.result === "missing" && i.kind !== "enum");
    const onlyNew = items.filter((i) => i.result === "only-new");
    more(missing.length + onlyNew.length);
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
      tick();
      if (!s) return;
      const k = items.indexOf(i);
      items[k] = s.found
        ? {
            ...i,
            result: s.same ? "matches" : "different",
            current: s.at ?? i.current,
            currentSays: s.says || i.currentSays,
            searched: "found",
            wide: true,
          }
        : { ...i, searched: "not-found", wide: true };
    });
    await eachLimited(onlyNew, 3, async (i) => {
      if (this.cancelled.has(run)) return;
      const s = await searchOldApp(
        this.studio,
        projectId,
        t.roots.legacy,
        { subject: i.subject, says: i.currentSays },
        fresh,
      );
      tick();
      if (!s) return;
      const k = items.indexOf(i);
      items[k] = s.found
        ? {
            ...i,
            result: s.same ? "matches" : "different",
            legacy: s.at ?? i.legacy,
            legacySays: s.says || i.legacySays,
            searched: "found",
            wide: true,
          }
        : { ...i, searched: "not-found", wide: true };
    });
    // A rule with a point of its own is judged by that point, not by "same".
    const pointed = new Set(items.flatMap((i) => (i.ruleId ? [i.ruleId] : [])));
    return {
      ok: true,
      // A verdict needs a real file on each side it speaks of; otherwise it is Unsure.
      items: withEvidence(items, t.roots),
      same: asked.data.same.filter((r) => mine.has(r) && !pointed.has(r)),
    };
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
      this.studio.runInBackground(projectId, "parity-reasons", async () => {
        await findReasons(this.studio, projectId);
        await checkSavedEvidence(this.studio, projectId);
      });
    }
  }
}

/** An old file's whole text, or "" when it isn't in the old app's folder or can't be read. */
function readLegacy(root: string, path: string): string {
  const abs = resolve(root, path);
  if (abs !== root && !abs.startsWith(root + sep)) return "";
  return readText(abs, 2_000_000) ?? "";
}
