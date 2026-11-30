import type {
  GateMergeAllowance,
  GateMergeReason,
  MergePrRequest,
  PrGateRecord,
  PrGateStanding,
} from "@codefactory/contracts";
import { conflict } from "../errors";

/**
 * The merge refusal (§9 Gates on a session's pull request): a person's merge in CodeFactory is
 * refused while the pull request's gates are red or haven't finished, unless the person allows
 * it with a reason, which is recorded for that head. Gates that are off or passed refuse nothing.
 */

/** What stands in the way of a merge, or null when nothing does. */
export function mergeObstacle(standing: PrGateStanding): GateMergeReason | null {
  if (standing.state === "failed") return "red";
  if (standing.state === "waiting" || standing.state === "running") return "unfinished";
  return null;
}

/**
 * Whether an allowance already recorded for the head covers the obstacle. An allowance to merge
 * on red also covers gates that hadn't finished; one given for unfinished gates doesn't cover
 * a head that has since failed.
 */
export function mergeAllowed(
  record: PrGateRecord | null,
  head: string,
  why: GateMergeReason,
): boolean {
  return (record?.mergeAllowances ?? []).some(
    (a) => a.head === head && (a.why === "red" || why === "unfinished"),
  );
}

/** The 409 for a merge that needs an allowance: it says what, and how to go on. */
export function mergeRefusal(why: GateMergeReason, standing: PrGateStanding) {
  const detail = standing.detail ? ` ${standing.detail}` : "";
  return why === "red"
    ? conflict(
        `The pull request's gates are red.${detail} Merge anyway only with a reason, which is recorded.`,
        "gates_red",
      )
    : conflict(
        `The pull request's gates haven't finished.${detail} Merge anyway only with a reason, which is recorded.`,
        "gates_unfinished",
      );
}

/** The allowance a person's reason becomes. */
export function mergeAllowanceOf(
  head: string,
  why: GateMergeReason,
  standing: PrGateStanding,
  allow: NonNullable<MergePrRequest["allowRedGates"]>,
  at: Date,
): GateMergeAllowance {
  return {
    head,
    why,
    detail: standing.detail,
    by: "user",
    reason: allow.reason,
    at: at.toISOString(),
  };
}
