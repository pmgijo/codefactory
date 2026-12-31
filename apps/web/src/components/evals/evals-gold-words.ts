import type { GoldCandidate, GoldVerdict } from "@codefactory/contracts";

/** Plain words for the ground truth's verdicts and states. */

export const VERDICT: Record<GoldVerdict, string> = {
  matches: "Matches",
  different: "Different",
  missing: "Missing in the new app",
  replaced: "Replaced by another design",
  "only-new": "Only in the new app",
};

export const VERDICT_TONE: Record<GoldVerdict, string> = {
  matches: "text-status-done",
  different: "text-amber-600 dark:text-amber-400",
  missing: "text-status-failed",
  replaced: "text-muted-foreground",
  "only-new": "text-muted-foreground",
};

export const BUILT: Record<GoldCandidate["built"], string> = {
  built: "Mostly built",
  partial: "In between",
  missing: "Mostly missing",
};

export const said = (v: GoldVerdict | null) => (v ? VERDICT[v] : "Said nothing of it");
