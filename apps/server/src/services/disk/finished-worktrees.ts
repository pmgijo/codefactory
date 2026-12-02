import {
  ACTIVE_SESSION_STATUSES,
  type CleanupReason,
  type Session,
  type SessionStatus,
} from "@codefactory/contracts";

const DAY_MS = 24 * 60 * 60 * 1000;
const IN_USE: ReadonlySet<SessionStatus> = new Set(ACTIVE_SESSION_STATUSES);

/**
 * Why a session's worktree is finished (§9 Worktree cleanup), or null while it may still be
 * needed. Finished: an agent session in a project, with a worktree on disk, not archived, not
 * working, whose pull request is merged or closed, or that has been idle for `afterDays` without
 * an open pull request.
 */
export function finishedReason(
  session: Session,
  now: Date,
  afterDays: number,
): CleanupReason | null {
  if (session.role !== "agent" || !session.projectId) return null;
  if (!session.worktreePath || session.worktreeRemovedAt || session.archivedAt) return null;
  if (IN_USE.has(session.status)) return null;
  if (session.pr?.state === "merged") return "pr_merged";
  if (session.pr?.state === "closed") return "pr_closed";
  if (session.pr && (session.pr.state === "open" || session.pr.state === "draft")) return null;
  return now.getTime() - Date.parse(session.updatedAt) >= afterDays * DAY_MS ? "idle" : null;
}

/** Whole days since the session last changed. */
export function idleDays(session: Session, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - Date.parse(session.updatedAt)) / DAY_MS));
}

/** Whether free space is under either threshold (0 turns a threshold off). */
export function isLow(
  free: number,
  total: number,
  minFreeGb: number,
  minFreePercent: number,
): boolean {
  const underBytes = minFreeGb > 0 && free < minFreeGb * 1024 ** 3;
  const underShare = minFreePercent > 0 && total > 0 && (free / total) * 100 < minFreePercent;
  return underBytes || underShare;
}
