import type { FactoryItem, Session } from "@codefactory/contracts";

/**
 * Who holds a piece of work's one worktree (§10.1, One worktree per piece of work) when that is
 * not the item's builder: the session that created it, or a PR agent that was let go while its
 * worktree was still on disk. The worktree stays the work's, and is found through this record.
 */

/**
 * `worktree_owner_<session>`: the session that created the work's worktree when the work had
 * none (a reviewer of a revert opened through the API, or of work whose author is gone). It may
 * stop being the item's reviewer; the worktree stays the work's, and is found through this.
 */
const OWNER = "worktree_owner_";

/** Whether a nudge records who created the work's worktree (kept when the item starts afresh). */
export function isWorktreeOwnerRecord(key: string): boolean {
  return key.startsWith(OWNER);
}

/** The nudges recording that `sessionId` created the work's worktree. */
export function withWorktreeOwner(
  nudges: FactoryItem["nudges"],
  sessionId: string,
  at: string,
): FactoryItem["nudges"] {
  const rest = Object.fromEntries(Object.entries(nudges).filter(([k]) => !k.startsWith(OWNER)));
  return { ...rest, [`${OWNER}${sessionId}`]: at };
}

/**
 * The nudges once `session` stops being the item's agent (a PR agent let go): when the work's
 * worktree is its own and still on disk, it stays recorded as the work's, so the next agent
 * starts there instead of making a second one beside it.
 */
export function keepingWorktreeOf(
  nudges: FactoryItem["nudges"],
  session: Pick<Session, "id" | "worktreePath" | "worktreeRemovedAt">,
  at: string,
): FactoryItem["nudges"] {
  if (!session.worktreePath || session.worktreeRemovedAt) return nudges;
  return withWorktreeOwner(nudges, session.id, at);
}

/** The session recorded as holding the work's worktree; null when none is. */
export function worktreeOwnerId(item: Pick<FactoryItem, "nudges">): string | null {
  const key = Object.keys(item.nudges).find((k) => k.startsWith(OWNER));
  return key ? key.slice(OWNER.length) : null;
}
