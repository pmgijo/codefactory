import type { Session } from "@codefactory/contracts";
import { GitMerge } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useSessionActions } from "@/lib/session-actions";

/** Where "Keep it" is remembered, per session, in this browser. */
export const keepKey = (sessionId: string) => `codefactory.mergedCleanup.keep.${sessionId}`;

function kept(sessionId: string): boolean {
  try {
    return localStorage.getItem(keepKey(sessionId)) === "1";
  } catch {
    return false;
  }
}

/**
 * Whether to offer the cleanup: an agent session whose pull request merged, with its worktree
 * still on disk, not archived, and not kept by the person.
 */
export function offersCleanup(session: Session): boolean {
  return (
    session.role === "agent" &&
    session.pr?.state === "merged" &&
    Boolean(session.worktreePath) &&
    !session.worktreeRemovedAt &&
    !session.archivedAt
  );
}

/**
 * Once a session's pull request is merged (here or on GitHub), the session offers to clean up
 * its worktree then and there: Remove worktree archives the session, which removes the worktree
 * (keeping one with uncommitted changes, as archiving always does), and Keep it hides the offer
 * for this session.
 */
export function MergedCleanup({ session }: { session: Session }) {
  const [hidden, setHidden] = useState(() => kept(session.id));
  const actions = useSessionActions(session);
  if (hidden || !offersCleanup(session)) return null;
  const keep = () => {
    try {
      localStorage.setItem(keepKey(session.id), "1");
    } catch {
      // Private mode: the offer just comes back next time.
    }
    setHidden(true);
  };
  return (
    <div
      className="mx-auto w-full max-w-[var(--chat-width,46rem)] px-3 pb-2 sm:px-6"
      data-testid="merged-cleanup"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-status-done/30 bg-status-done/[0.06] px-3.5 py-2.5">
        <GitMerge className="size-4 shrink-0 text-status-done" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium">
            Pull request #{session.pr?.number} is merged. Clean up this session's worktree?
          </p>
          <p className="text-2xs text-muted-foreground">
            The branch and the turn checkpoints are kept, and a worktree with uncommitted changes is
            never deleted without asking. Messaging the session later recreates it.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="ghost" size="sm" onClick={keep}>
            Keep it
          </Button>
          <Button size="sm" onClick={actions.archive}>
            Remove worktree
          </Button>
        </div>
      </div>
    </div>
  );
}
