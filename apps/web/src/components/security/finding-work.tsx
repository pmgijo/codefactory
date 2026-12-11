import {
  SECURITY_BUSY_STATES,
  type SecurityFindingWork,
  type SecurityWorkState,
} from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

/**
 * Whether an agent works on a security issue, or did (`SecurityFindingWork`), as a badge on its
 * row in the Security tab, linking to the work. While an agent is at it (`BUSY`), the issue can't
 * be ticked for another fix.
 */

const LABEL: Record<SecurityWorkState, string> = {
  fixing: "Being fixed",
  fix_session: "In a fix session",
  waiting_scan: "Fixed, waiting for scan",
  failed: "Fix failed, retrying later",
  left: "Left on purpose",
  rejected: "Fix rejected",
  needs_person: "Needs you",
};

const HINT: Record<SecurityWorkState, string> = {
  fixing: "An Automated Workflow batch is fixing it.",
  fix_session: "A fix session is working on it.",
  waiting_scan:
    "A merged pull request fixed it; it disappears after the tool's next scan of the default branch.",
  failed: "A batch failed on it; the Automated Workflow tries again later.",
  left: "The builder left it as it is.",
  rejected:
    "A person rejected the batch that fixed it. It's tried again once the tool reports it differently.",
  needs_person: "Two batches tried to fix it and the tool still reports it.",
};

const TONE: Record<SecurityWorkState, string> = {
  fixing: "bg-status-running/15 text-status-running",
  fix_session: "bg-status-running/15 text-status-running",
  waiting_scan: "bg-status-done/15 text-status-done",
  failed: "bg-status-waiting/15 text-status-waiting",
  left: "bg-muted text-muted-foreground",
  rejected: "bg-muted text-muted-foreground",
  needs_person: "bg-status-failed/15 text-status-failed",
};

/** States in which an agent is at the issue now: it can't be picked for another fix. */
export const BUSY: ReadonlySet<SecurityWorkState> = new Set(SECURITY_BUSY_STATES);

export function FindingWorkBadge({
  work,
  projectId,
}: {
  work: SecurityFindingWork;
  projectId: string;
}) {
  const title = [HINT[work.state], work.reason, work.title].filter(Boolean).join("\n");
  const className = cn(
    "shrink-0 rounded px-1.5 py-0.5 text-3xs font-medium whitespace-nowrap hover:underline",
    TONE[work.state],
  );
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  if (work.itemId) {
    return (
      <Link
        to="/projects/$projectId/factory/$itemId"
        params={{ projectId, itemId: work.itemId }}
        className={className}
        title={title}
        onClick={stop}
        data-testid="security-work-badge"
      >
        {LABEL[work.state]}
      </Link>
    );
  }
  if (work.sessionId) {
    return (
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: work.sessionId }}
        className={className}
        title={title}
        onClick={stop}
        data-testid="security-work-badge"
      >
        {LABEL[work.state]}
      </Link>
    );
  }
  return (
    <span className={className} title={title} data-testid="security-work-badge">
      {LABEL[work.state]}
    </span>
  );
}
