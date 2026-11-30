import type {
  FactoryItem,
  FactoryTuning,
  MergeCheck,
  MergeCheckName,
} from "@codefactory/contracts";
import { planAllowance } from "@codefactory/contracts";
import type { ChecksOutcome } from "./checks";

/**
 * What a planned feature's part waits on (§10.1 Parts), pure. A part's review waits on its gates,
 * not on CI: CI, the test results, screenshots and protected paths are checked on the final head,
 * after Accept, before the one merge. The rest decide the part: gates, diff rules, the review
 * (with its tests and security pass) and the size allowance. Merge conflicts hold it, so the
 * builder resolves them before the next part starts.
 */

/** Checks that wait for the final head while parts are built. */
const FINAL_ONLY: ReadonlySet<MergeCheckName> = new Set([
  "ci",
  "test_results",
  "ui_evidence",
  "protected_paths",
]);

/** The detail of a check that waits for the final head. */
export const AFTER_LAST_PART = "Checked on the final head, after the last part";

/** A part's checks and outcome, from the merge checks evaluated on its head. */
export function partChecks(
  checks: readonly MergeCheck[],
  conflicting: boolean,
): { checks: MergeCheck[]; outcome: ChecksOutcome } {
  const out = checks.map((c) =>
    FINAL_ONLY.has(c.name) && c.state !== "pass" && c.state !== "skipped"
      ? { ...c, state: "pending" as const, detail: AFTER_LAST_PART, escalate: false }
      : c,
  );
  const own = out.filter((c) => !FINAL_ONLY.has(c.name));
  const outcome: ChecksOutcome = own.some((c) => c.state === "fail")
    ? "fail"
    : conflicting || own.some((c) => c.state === "pending")
      ? "pending"
      : "pass";
  return { checks: out, outcome };
}

/**
 * The size limits a planned feature's pull request is held to (§8.6): the approved plan is the
 * allowance, each part held to the limit, so the PR as a whole may grow by one limit per part
 * built so far. Any other item: the tuning's limits.
 */
export function sizeTuning(
  tuning: FactoryTuning,
  item: Pick<FactoryItem, "plan">,
): Pick<FactoryTuning, "maxChangedLines" | "maxChangedFiles"> & FactoryTuning {
  const plan = item.plan;
  if (!plan || plan.phase === "proposed") return tuning;
  const parts = plan.phase === "building" ? (plan.current ?? 0) + 1 : planAllowance(item);
  const scale = (n: number | null) => (n === null ? null : n * parts);
  return {
    ...tuning,
    maxChangedLines: scale(tuning.maxChangedLines),
    maxChangedFiles: scale(tuning.maxChangedFiles),
  };
}
