import { z } from "zod";

/**
 * Holdout acceptance checks (`docs/software-factory.md`, "Holdout checks"): with
 * `FactoryTuning.holdoutChecks` on, the independent reviewer writes acceptance tests of its own
 * from the issue, the spec and its criteria, runs them against the change, and reports a result
 * per criterion. The tests are kept by CodeFactory and never shown to the author: a revise round
 * tells the author which criterion failed and what was seen, not the test, so the author can't fit
 * the code to the check. Every later review of the same work runs them again.
 */

/** At most this many test files per item, and characters per file and in all. */
export const HOLDOUT_MAX_FILES = 8;
export const HOLDOUT_FILE_MAX_CHARS = 12_000;
export const HOLDOUT_TOTAL_MAX_CHARS = 40_000;

/** Where a reviewer writes its holdout tests while it runs them, relative to its worktree. */
export const HOLDOUT_DIR = ".codefactory-holdout";

/** A relative path inside `HOLDOUT_DIR`: no absolute path, drive, `..` or backslash. */
export const HoldoutPath = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine(
    (p) =>
      !p.startsWith("/") &&
      !p.includes("\\") &&
      !/^[a-zA-Z]:/.test(p) &&
      p.split("/").every((part) => part !== ".." && part !== "." && part !== ""),
    { message: `A path relative to ${HOLDOUT_DIR}/, without .. or a leading /` },
  );

export const HoldoutFile = z.object({
  /** Relative to `HOLDOUT_DIR`, e.g. `export-csv.test.ts`. */
  path: HoldoutPath,
  content: z.string().max(HOLDOUT_FILE_MAX_CHARS),
});
export type HoldoutFile = z.infer<typeof HoldoutFile>;

/**
 * One acceptance criterion's holdout result. `passed` is null when the criterion couldn't be
 * tested this way (it needs a person's eye, an outside service), which `note` must explain.
 */
export const HoldoutResult = z.object({
  /** The criterion's number in the reviewer's brief, from 1. */
  criterion: z.int().min(1),
  passed: z.boolean().nullable(),
  /** What the test checked and saw; never the test's code, since the author reads it. */
  note: z.string().max(500).optional(),
});
export type HoldoutResult = z.infer<typeof HoldoutResult>;

/** What a reviewer sends with its verdict while holdout checks are on. */
export const ReviewHoldout = z.object({
  results: z.array(HoldoutResult).max(50),
  /** The tests as they ran: kept by CodeFactory, restored for every later review. */
  files: z
    .array(HoldoutFile)
    .max(HOLDOUT_MAX_FILES)
    .default([])
    .refine((files) => files.reduce((n, f) => n + f.content.length, 0) <= HOLDOUT_TOTAL_MAX_CHARS, {
      message: `At most ${HOLDOUT_TOTAL_MAX_CHARS.toLocaleString("en-US")} characters of tests in all`,
    }),
  /** The command that ran them, e.g. `pnpm vitest run .codefactory-holdout`. */
  command: z.string().max(300).optional(),
});
export type ReviewHoldout = z.infer<typeof ReviewHoldout>;

/** The holdout tests CodeFactory keeps on an item (`FactoryItem.holdout`). */
export const ItemHoldout = z.object({
  files: z.array(HoldoutFile).max(HOLDOUT_MAX_FILES),
  command: z.string().max(300).optional(),
  /** When a reviewer last sent them. */
  updatedAt: z.string(),
});
export type ItemHoldout = z.infer<typeof ItemHoldout>;

/**
 * Why a verdict can't be recorded while holdout checks are on, or null when it can. A verdict
 * that only the reviewer's environment stands behind, and a `reject`, need no results. Any other
 * needs one result for each of the `criteria` criteria, at least one test file, and no failed
 * result in an `approve`.
 */
export function holdoutProblem(
  verdict: { verdict: string; blockers?: string; holdout?: ReviewHoldout },
  criteria: number,
): string | null {
  if (verdict.verdict === "reject" || verdict.blockers === "environment") return null;
  const holdout = verdict.holdout;
  if (!holdout) {
    return `Holdout checks are on for this project: send \`holdout\` with a result for each of the ${criteria} acceptance criteria and the test files you ran.`;
  }
  const seen = new Set(holdout.results.map((r) => r.criterion));
  const missing = Array.from({ length: criteria }, (_, i) => i + 1).filter((n) => !seen.has(n));
  if (missing.length > 0) {
    return `\`holdout.results\` has no result for criterion ${missing.join(", ")}: add one for each (\`passed: null\` with a note when it can't be tested).`;
  }
  const unexplained = holdout.results.filter((r) => r.passed === null && !r.note?.trim());
  if (unexplained.length > 0) {
    return `Say in \`note\` why criterion ${unexplained.map((r) => r.criterion).join(", ")} couldn't be tested.`;
  }
  if (criteria > 0 && holdout.files.length === 0) {
    return "`holdout.files` is empty: send the test files you ran, so later reviews run them again.";
  }
  const failed = holdout.results.filter((r) => r.passed === false);
  if (verdict.verdict === "approve" && failed.length > 0) {
    return `Not recorded: an \`approve\` can't have failed holdout checks (criterion ${failed.map((r) => r.criterion).join(", ")}). Submit \`request_changes\`, saying in each result's note what was seen.`;
  }
  return null;
}

/**
 * Whether holdout checks apply to an item's reviews: whole reviews only, so not to a planned
 * feature, whose parts are reviewed one at a time and accepted against every criterion at the end.
 */
export function holdoutApplies(item: { plan?: unknown }): boolean {
  return !item.plan;
}
