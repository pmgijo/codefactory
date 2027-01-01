import { z } from "zod";
import { Id, Timestamp } from "./common";
import { GoldCandidate, GoldScore, GoldSet } from "./evals-gold";
import { MappingOption, MappingScore, MappingSet } from "./evals-mapping";

/**
 * Evals: how often Code Factory's agent steps get it right. A run samples saved results of each
 * check (a tag, a placed feature, a compare point, a gap), checks each again against the real
 * code, and lists the wrong ones in plain words. The person's right/wrong marks grow a golden
 * set, and every wrong result is a gap with a stable id, so the next run shows it fixed, still
 * there or new. Checks are named by id, so steps outside Product Studio can join later.
 */

const Text = (max: number) => z.string().trim().max(max);

export const EvalVerdict = z.enum(["right", "wrong", "unsure"]);
export type EvalVerdict = z.infer<typeof EvalVerdict>;

/** One saved result, checked again. */
/**
 * Why an agent step got a result wrong: its search looked in too few places, it compared an old
 * call that was replaced by another design, it cited the wrong old code (a config file, say), its
 * evidence was weak (a folder or a test), it guessed a number, the point was too vague to check,
 * or something else.
 */
export const EVAL_CAUSES = [
  "narrow-search",
  "replaced-call",
  "wrong-old-reference",
  "weak-evidence",
  "guessed-count",
  "vague",
  "other",
] as const;
export type EvalCause = (typeof EVAL_CAUSES)[number];

export const EvalSample = z.object({
  /** Stable across runs: the check and the result's own id, which makes the gap's id. */
  id: Text(300).min(1),
  check: Text(60).min(1),
  /** What it is about, in plain words (a feature's or a capability's name), never code. */
  subject: Text(300).min(1),
  /** What the step said about it. */
  claim: Text(600).default(""),
  verdict: EvalVerdict,
  /** Why, in a plain sentence. */
  why: Text(600).default(""),
  /**
   * Why an unsure one is unsure: `no-code` (the searches found nothing, so the search is what to
   * improve), `not-settled` (the code found can't settle it: one for a person to mark), or
   * `no-answer` (the agent didn't answer). Null when it was judged.
   */
  unsure: z.enum(["no-code", "not-settled", "no-answer"]).nullable().default(null),
  /** Where in the code the reviewer found it, as "path:line", when it found it. */
  at: Text(500).nullable().default(null),
  /** Where in the old app's code, for a check of both apps. */
  oldAt: Text(500).nullable().default(null),
  /** What it belongs to, such as the capability, for a table by group. */
  group: Text(300).nullable().default(null),
  /** A wrong one that was partly right: some of it holds. */
  partly: z.boolean().default(false),
  /** Why the step got it wrong, in a few known kinds, for the advice. */
  cause: z.enum(EVAL_CAUSES).nullable().default(null),
  /** The person's mark: it wins over the verdict, and the sample joins the golden set. */
  mark: z.enum(["right", "wrong"]).nullable().default(null),
});
export type EvalSample = z.infer<typeof EvalSample>;

/** How one check did in a run. */
export const EvalCheckResult = z.object({
  check: Text(60).min(1),
  label: Text(120).min(1),
  sampled: z.int().min(0),
  right: z.int().min(0),
  wrong: z.int().min(0),
  unsure: z.int().min(0),
  /** Why it couldn't run, such as nothing saved to check yet; null when it ran. */
  skipped: Text(300).nullable().default(null),
});
export type EvalCheckResult = z.infer<typeof EvalCheckResult>;

export const EvalRun = z.object({
  id: Id,
  startedAt: Timestamp,
  finishedAt: Timestamp.nullable().default(null),
  status: z.enum(["running", "done", "failed"]),
  /** Where a running eval is, in words. */
  step: Text(300).default(""),
  error: Text(1_000).nullable().default(null),
  /** Code Factory's version, and its commit when it runs from a repository: what was checked. */
  version: Text(60).default(""),
  commit: Text(60).nullable().default(null),
  checks: z.array(EvalCheckResult).max(50).default([]),
  samples: z.array(EvalSample).max(1_000).default([]),
  /** What to fix, one plain line each, for a person to act on. */
  fixes: z.array(Text(400)).max(12).default([]),
  /** The compare scored against the person's ground truth; null with none reviewed yet. */
  gold: GoldScore.nullable().default(null),
});
export type EvalRun = z.infer<typeof EvalRun>;

export const EvalCheckInfo = z.object({
  id: Text(60).min(1),
  label: Text(120).min(1),
  about: Text(400).default(""),
});
export type EvalCheckInfo = z.infer<typeof EvalCheckInfo>;

/** A project's evals: its runs, newest first, and the checks that can run. */
export const EvalsView = z.object({
  projectId: Id,
  checks: z.array(EvalCheckInfo).default([]),
  runs: z.array(EvalRun).max(20).default([]),
  running: z.boolean().default(false),
  /** The person's ground truth, and the capabilities to pick one from. */
  gold: GoldSet.nullable().default(null),
  goldCandidates: z.array(GoldCandidate).max(2_000).default([]),
  /** The person's feature-to-capability ground truth, matching's score on it, and the capabilities. */
  mapping: MappingSet.nullable().default(null),
  mappingScore: MappingScore.nullable().default(null),
  mappingOptions: z.array(MappingOption).max(2_000).default([]),
});
export type EvalsView = z.infer<typeof EvalsView>;

/** Start an eval run: every check, or only the one named. */
export const RunEvalsRequest = z.object({ check: Text(60).min(1).nullable().default(null) });
export type RunEvalsRequest = z.infer<typeof RunEvalsRequest>;

export const MarkEvalRequest = z.object({
  runId: Id,
  sampleId: Text(300).min(1),
  mark: z.enum(["right", "wrong"]).nullable(),
});
export type MarkEvalRequest = z.infer<typeof MarkEvalRequest>;

/** The verdict that counts: the person's mark when given. */
export function verdictOf(s: EvalSample): EvalVerdict {
  return s.mark ?? s.verdict;
}

/** Results a step needs judged right or wrong before its share right means anything. */
export const EVAL_MIN_JUDGED = 5;

/**
 * Right out of right and wrong, 0-1; null until at least `EVAL_MIN_JUDGED` were judged. Unsure
 * ones never count.
 */
export function accuracyOf(c: Pick<EvalCheckResult, "right" | "wrong">): number | null {
  return c.right + c.wrong >= EVAL_MIN_JUDGED ? c.right / (c.right + c.wrong) : null;
}

/** A check's counts from its samples, the person's marks winning. */
export function countSamples(samples: EvalSample[]): {
  right: number;
  wrong: number;
  unsure: number;
} {
  const n = { right: 0, wrong: 0, unsure: 0 };
  for (const s of samples) n[verdictOf(s)] += 1;
  return n;
}

export type EvalGapState = "fixed" | "still" | "new";

/**
 * The gaps of a run against the run before: each wrong result is a gap by its sample id. One
 * wrong before and right or unsure now is fixed; wrong both times is still there; wrong only now
 * is new.
 */
export function compareEvalRuns(
  now: EvalRun,
  before: EvalRun | null,
): { sample: EvalSample; state: EvalGapState }[] {
  const was = new Map((before?.samples ?? []).map((s) => [s.id, s] as const));
  const out: { sample: EvalSample; state: EvalGapState }[] = [];
  for (const s of now.samples) {
    const old = was.get(s.id);
    const wrongBefore = old ? verdictOf(old) === "wrong" : false;
    if (verdictOf(s) === "wrong") out.push({ sample: s, state: wrongBefore ? "still" : "new" });
    else if (wrongBefore) out.push({ sample: s, state: "fixed" });
  }
  const rank = { new: 0, still: 1, fixed: 2 };
  return out.sort((a, b) => rank[a.state] - rank[b.state]);
}

/** A short stable id for a gap, to read out or note down: the check and four characters. */
export function gapCode(sample: Pick<EvalSample, "id" | "check">): string {
  let h = 0;
  for (const ch of sample.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const tag = sample.check.slice(0, 3).toUpperCase();
  return `${tag}-${h.toString(36).toUpperCase().padStart(4, "0").slice(-4)}`;
}
