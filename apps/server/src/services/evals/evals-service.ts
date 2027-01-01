import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  countSamples,
  type DraftGoldRequest,
  type EvalCheckResult,
  type EvalRun,
  type EvalSample,
  type EvalsView,
  EvalsView as EvalsViewSchema,
  type EvalVerdict,
  type ImportGoldRequest,
  type ImportMappingRequest,
  type MarkEvalRequest,
  type ReviewGoldRequest,
  type ReviewManyMappingRequest,
  type ReviewMappingRequest,
  SOURCE_VERSION,
  scoreGold,
  scoreMapping,
  verdictOf,
} from "@codefactory/contracts";
import { writeFileAtomicSync } from "../../replace-file";
import { conflict, notFound } from "../errors";
import { type GoldPort, GoldStore } from "./gold-store";
import { type MappingPort, MappingStore } from "./mapping-store";

/**
 * Evals: how often an agent step's saved results are right, checked again against the real code.
 * Each kind of result is a check (`EvalCheck`); Product Studio brings its own, and other parts of
 * Code Factory can bring theirs. Read-only: a run reads saved results and code, and writes only
 * its own record, in Code Factory's home, never in the project.
 */

/** One saved result to check again. */
export interface EvalItem {
  /** Stable across runs (the result's own id), so a wrong one is the same gap next time. */
  id: string;
  subject: string;
  claim: string;
  judge: () => Promise<{
    verdict: EvalVerdict;
    why: string;
    unsure?: EvalSample["unsure"];
    /** Where in the code the reviewer found it, as "path:line". */
    at?: string | null;
    oldAt?: string | null;
    partly?: boolean;
    cause?: EvalSample["cause"];
  } | null>;
  /** What it belongs to, such as its capability, for a table by group. */
  group?: string;
}

export interface EvalCheck {
  id: string;
  label: string;
  about: string;
  /**
   * Results to check: those in `again` first, while they are still saved, then others picked at
   * random, `fresh` of them. A string says why nothing can be checked yet.
   */
  sample(projectId: string, again: Set<string>, fresh: number): EvalItem[] | string;
}

export interface EvalsDeps {
  /** Where each project's runs are kept. */
  dir: string;
  checks: (projectId: string) => EvalCheck[];
  /** What to fix, from the wrong results, one plain line each. */
  summarise?: (projectId: string, wrong: EvalSample[]) => Promise<string[]>;
  now?: () => Date;
  log?: (line: string) => void;
  /** The ground truth's drafting and the compare's answers to it. */
  gold?: GoldPort;
  /** The capabilities and matching's places, for the feature-to-capability ground truth. */
  mapping?: MappingPort;
}

/** The check name that scores the ground truth alone, with no agent call. */
export const GOLD_CHECK = "gold";

const FRESH = 12;
const KEPT_RUNS = 20;
const LANES = 3;

export class EvalsService {
  private readonly running = new Set<string>();
  private commit: Promise<string | null> | null = null;
  private readonly gold: GoldStore;
  private readonly mapping: MappingStore;

  constructor(private readonly deps: EvalsDeps) {
    this.mapping = new MappingStore(deps.dir, () => this.now(), deps.log);
    this.gold = new GoldStore(
      deps.dir,
      deps.gold,
      () => this.commitOf(),
      () => this.now(),
      deps.log,
    );
  }

  view(projectId: string): EvalsView {
    let checks: { id: string; label: string; about: string }[] = [];
    try {
      checks = this.deps
        .checks(projectId)
        .map((c) => ({ id: c.id, label: c.label, about: c.about }));
    } catch (error) {
      this.deps.log?.(`evals: listing the checks of ${projectId}: ${String(error)}`);
    }
    return EvalsViewSchema.parse({
      projectId,
      checks,
      runs: this.read(projectId),
      running: this.running.has(projectId),
      gold: this.gold.read(projectId),
      goldCandidates: this.deps.gold ? this.gold.candidates(projectId) : [],
      ...this.mappingView(projectId),
    });
  }

  /** The mapping ground truth, matching scored against it (plain comparing), and the options. */
  private mappingView(projectId: string) {
    const mapping = this.mapping.read(projectId);
    const port = this.deps.mapping;
    try {
      return {
        mapping,
        mappingScore:
          port && mapping?.items.some((i) => i.review)
            ? scoreMapping(mapping.items, port.matched(projectId))
            : null,
        mappingOptions: port?.options(projectId) ?? [],
      };
    } catch (error) {
      this.deps.log?.(`evals: mapping of ${projectId}: ${String(error)}`);
      return { mapping, mappingScore: null, mappingOptions: [] };
    }
  }

  /** Load drafted verdicts as unreviewed ground truth items. */
  importGold(projectId: string, req: ImportGoldRequest): EvalsView {
    this.gold.importItems(projectId, req);
    return this.view(projectId);
  }

  importMapping(projectId: string, req: ImportMappingRequest): EvalsView {
    this.mapping.importItems(projectId, req);
    return this.view(projectId);
  }

  reviewMapping(projectId: string, req: ReviewMappingRequest): EvalsView {
    this.mapping.review(projectId, req);
    return this.view(projectId);
  }

  /** Mark many drafted places right at once. */
  confirmMapping(projectId: string, req: ReviewManyMappingRequest): EvalsView {
    this.mapping.confirmMany(projectId, req);
    return this.view(projectId);
  }

  /** Draft the ground truth for some capabilities, in the background. */
  draftGold(projectId: string, req: DraftGoldRequest): EvalsView {
    this.gold.draft(projectId, req);
    return this.view(projectId);
  }

  /** The person's review of one drafted item. */
  reviewGold(projectId: string, req: ReviewGoldRequest): EvalsView {
    this.gold.review(projectId, req);
    return this.view(projectId);
  }

  /** Start a run in the background, of every check or only `only`; 409 while one runs. */
  run(projectId: string, only: string | null = null): EvalsView {
    if (this.running.has(projectId)) throw conflict("An eval is already running", "evals_running");
    const runs = this.read(projectId);
    const run: EvalRun = {
      id: randomUUID(),
      startedAt: this.now().toISOString(),
      finishedAt: null,
      status: "running",
      step: "Starting",
      error: null,
      version: SOURCE_VERSION,
      commit: null,
      checks: [],
      samples: [],
      fixes: [],
      gold: null,
    };
    this.write(projectId, [run, ...runs]);
    this.running.add(projectId);
    void this.go(projectId, run, runs, only)
      .catch((error) => {
        this.save(projectId, run.id, (r) => ({
          ...r,
          status: "failed",
          finishedAt: this.now().toISOString(),
          error: String(error).slice(0, 1_000),
        }));
      })
      .finally(() => this.running.delete(projectId));
    return this.view(projectId);
  }

  /** The person's mark on one result; it grows the golden set and counts in the run. */
  mark(projectId: string, req: MarkEvalRequest): EvalsView {
    const runs = this.read(projectId);
    const run = runs.find((r) => r.id === req.runId);
    if (!run?.samples.some((s) => s.id === req.sampleId))
      throw notFound("No such eval result", "evals_no_sample");
    this.save(projectId, run.id, (r) =>
      recount({
        ...r,
        samples: r.samples.map((s) => (s.id === req.sampleId ? { ...s, mark: req.mark } : s)),
      }),
    );
    return this.view(projectId);
  }

  private async go(
    projectId: string,
    run: EvalRun,
    before: EvalRun[],
    only: string | null,
  ): Promise<void> {
    const commit = await this.commitOf();
    // Last run's wrong ones are checked again, so a fix shows as fixed; so is every marked one.
    const last = before.find((r) => r.status === "done" && r.checks.length > 0);
    const marks = new Map<string, EvalSample["mark"]>();
    for (const r of [...before].reverse())
      for (const s of r.samples) if (s.mark) marks.set(s.id, s.mark);
    const again = new Set([
      ...(last?.samples ?? []).filter((s) => verdictOf(s) === "wrong").map((s) => s.id),
      ...marks.keys(),
    ]);
    const checks: EvalCheckResult[] = [];
    const samples: EvalSample[] = [];
    // Scoring against the ground truth is plain matching: no agent is asked.
    const set = this.gold.read(projectId);
    const gold = set?.items.some((i) => i.review)
      ? scoreGold(set.items, this.gold.answers(projectId, set.items))
      : null;
    this.save(projectId, run.id, (r) => ({ ...r, gold }));
    const toRun = only === GOLD_CHECK ? [] : this.deps.checks(projectId);
    for (const check of toRun.filter((c) => !only || c.id === only)) {
      const items = check.sample(projectId, again, FRESH);
      if (typeof items === "string") {
        checks.push({
          check: check.id,
          label: check.label,
          sampled: 0,
          right: 0,
          wrong: 0,
          unsure: 0,
          skipped: items,
        });
        continue;
      }
      let done = 0;
      const step = () =>
        this.save(projectId, run.id, (r) => ({
          ...r,
          commit,
          step: `Checking ${check.label.toLowerCase()}: ${done} of ${items.length}`,
        }));
      step();
      const mine: EvalSample[] = new Array(items.length);
      await eachLimited(items, LANES, async (item, i) => {
        const got = await item.judge().catch(() => null);
        mine[i] = {
          id: item.id,
          check: check.id,
          subject: item.subject.slice(0, 300) || "(unnamed)",
          claim: item.claim.slice(0, 600),
          verdict: got?.verdict ?? "unsure",
          why: (got?.why ?? "The agent couldn't answer this one.").slice(0, 600),
          unsure: got
            ? got.verdict === "unsure"
              ? (got.unsure ?? "not-settled")
              : null
            : "no-answer",
          at: got?.at?.slice(0, 500) || null,
          oldAt: got?.oldAt?.slice(0, 500) || null,
          group: item.group?.slice(0, 300) || null,
          partly: got?.partly ?? false,
          cause: got?.verdict === "wrong" ? (got.cause ?? null) : null,
          mark: marks.get(item.id) ?? null,
        };
        done += 1;
        step();
      });
      samples.push(...mine);
      checks.push({
        check: check.id,
        label: check.label,
        sampled: mine.length,
        ...countSamples(mine),
        skipped: null,
      });
    }
    const wrong = samples.filter((s) => verdictOf(s) === "wrong");
    this.save(projectId, run.id, (r) => ({ ...r, checks, samples, step: "Writing what to fix" }));
    const fixes =
      wrong.length > 0 && this.deps.summarise
        ? await this.deps.summarise(projectId, wrong).catch(() => [])
        : [];
    this.save(projectId, run.id, (r) => ({
      ...r,
      commit,
      checks,
      samples,
      fixes: fixes.slice(0, 12),
      gold,
      status: "done",
      step: "",
      finishedAt: this.now().toISOString(),
    }));
  }

  /** Code Factory's own commit, when it runs from a repository. */
  private commitOf(): Promise<string | null> {
    this.commit ??= new Promise((resolve) => {
      const here = dirname(fileURLToPath(import.meta.url));
      execFile("git", ["rev-parse", "--short", "HEAD"], { cwd: here, timeout: 5_000 }, (err, out) =>
        resolve(err ? null : out.trim().slice(0, 60) || null),
      );
    });
    return this.commit;
  }

  private file(projectId: string): string {
    return join(this.deps.dir, `${projectId.replace(/[^\w.-]/g, "_")}.json`);
  }

  private read(projectId: string): EvalRun[] {
    const file = this.file(projectId);
    if (!existsSync(file)) return [];
    try {
      const parsed = EvalsViewSchema.shape.runs.safeParse(JSON.parse(readFileSync(file, "utf8")));
      return parsed.success ? parsed.data : [];
    } catch (error) {
      this.deps.log?.(`evals: reading ${file}: ${String(error)}`);
      return [];
    }
  }

  private write(projectId: string, runs: EvalRun[]): void {
    const file = this.file(projectId);
    mkdirSync(dirname(file), { recursive: true });
    writeFileAtomicSync(file, JSON.stringify(runs.slice(0, KEPT_RUNS)));
  }

  private save(projectId: string, runId: string, change: (r: EvalRun) => EvalRun): void {
    this.write(
      projectId,
      this.read(projectId).map((r) => (r.id === runId ? change(r) : r)),
    );
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }
}

/** A run's counts again from its samples, after a mark. */
function recount(run: EvalRun): EvalRun {
  return {
    ...run,
    checks: run.checks.map((c) =>
      c.skipped ? c : { ...c, ...countSamples(run.samples.filter((s) => s.check === c.check)) },
    ),
  };
}

async function eachLimited<T>(
  items: T[],
  limit: number,
  work: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await work(items[i] as T, i);
    }
  });
  await Promise.all(lanes);
}
