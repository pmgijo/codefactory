import type {
  SecurityClaimHolder,
  SecurityClaimState,
  SecurityFindingClaim,
} from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

/**
 * The Security list's "Being fixed" tags (`docs/security-issues.md`): which fix holds a finding,
 * so nothing takes it again while it's on its way to a merge.
 */

const HOLDER: Record<SecurityClaimHolder, string> = {
  factory: "Factory batch",
  automation: "Automation",
  session: "Fix session",
};

const STATE: Record<SecurityClaimState, string> = {
  working: "fixing",
  pr_open: "PR open",
  merged: "merged, waiting for the next scan",
  failed: "fix failed",
  finished: "finished",
  left: "left on purpose",
  rejected: "rejected",
};

const STATE_CLASS: Record<SecurityClaimState, string> = {
  working: "bg-status-running/15 text-status-running",
  pr_open: "bg-status-running/15 text-status-running",
  merged: "bg-status-done/15 text-status-done",
  failed: "bg-status-failed/10 text-status-failed",
  finished: "bg-muted text-muted-foreground",
  left: "bg-muted text-muted-foreground",
  rejected: "bg-status-failed/10 text-status-failed",
};

/** Whether a claim stops the finding from being picked for a new fix (its fix is still going). */
export const blocksFix = (c: SecurityFindingClaim) =>
  c.state === "working" || c.state === "pr_open";

/** The claims by `source:id`, newest first for each finding. */
export function claimsByKey(
  claims: readonly SecurityFindingClaim[],
): Map<string, SecurityFindingClaim[]> {
  const out = new Map<string, SecurityFindingClaim[]>();
  for (const c of claims) {
    const key = `${c.source}:${c.id}`;
    out.set(key, [...(out.get(key) ?? []), c]);
  }
  return out;
}

/** One tag: who holds the finding and where the fix stands, linking to its session and PR. */
export function ClaimTag({ claim }: { claim: SecurityFindingClaim }) {
  const label = `${HOLDER[claim.holder]} · ${claim.pr ? `PR #${claim.pr.number} ` : ""}${STATE[claim.state]}`;
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-3xs font-medium",
        STATE_CLASS[claim.state],
      )}
      title={claim.title}
      data-testid="security-claim-tag"
    >
      {claim.sessionId ? (
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: claim.sessionId }}
          className="hover:underline"
          onClick={stop}
        >
          {label}
        </Link>
      ) : (
        label
      )}
      {claim.pr && (
        <a
          href={claim.pr.url}
          target="_blank"
          rel="noreferrer"
          className="underline"
          onClick={stop}
        >
          open PR
        </a>
      )}
    </span>
  );
}
