import type { FactoryItem, FactoryItemWorktree, Session } from "@codefactory/contracts";

/**
 * Who holds a piece of work's one worktree (§10.1, One worktree per piece of work) when that is
 * not the item's builder: the session that created it, or a PR agent that was let go while its
 * worktree was still on disk. Recorded on the item (`FactoryItem.worktree`) when that session
 * starts or is let go. The folder, and whether it is still on disk, are always read from the
 * session itself, also once it is archived.
 */

/** The record that `sessionId` holds the work's worktree, from `at`. */
export function worktreeHeldBy(sessionId: string, at: string): FactoryItemWorktree {
  return { sessionId, since: at };
}

/**
 * The item's record once `session` stops being its agent (a PR agent let go): when the session
 * has a worktree of its own still on disk, that stays the work's, so the next agent starts
 * there instead of making a second one beside it. Otherwise the record is as it was.
 */
export function keepingWorktreeOf(
  item: Pick<FactoryItem, "worktree">,
  session: Pick<Session, "id" | "worktreePath" | "worktreeRemovedAt">,
  at: string,
): FactoryItemWorktree | null {
  if (!session.worktreePath || session.worktreeRemovedAt) return item.worktree;
  return item.worktree?.sessionId === session.id ? item.worktree : worktreeHeldBy(session.id, at);
}

/**
 * How long a recorded holder is given to get its folder: the runner's limit for preparing a
 * workspace. A session starts in the background, so its folder is known a little after it is
 * recorded.
 */
export const FOLDER_WAIT_MS = 10 * 60_000;

/**
 * Whether the recorded holder's folder isn't known yet but may still come: its session has none,
 * didn't fail, and was recorded less than `FOLDER_WAIT_MS` ago. Agents that need the work's
 * worktree wait for it meanwhile, rather than make a second one, and cleanup keeps the session.
 */
export function folderPending(
  record: FactoryItemWorktree,
  session: Pick<Session, "status" | "worktreePath" | "worktreeRemovedAt">,
  now: Date,
): boolean {
  if (session.worktreePath || session.worktreeRemovedAt || session.status === "failed") {
    return false;
  }
  return now.getTime() - Date.parse(record.since) < FOLDER_WAIT_MS;
}

/**
 * Whether the recorded holder never got its folder: the wait is over (or its session failed)
 * and it still has no worktree of its own. Its start may yet be running somewhere, so no second
 * worktree is made in its place: a person looks. A holder whose worktree cleanup removed isn't
 * this case (its agent brings it back), nor is one whose session is gone.
 */
export function folderNeverCame(
  record: FactoryItemWorktree,
  session: Pick<Session, "status" | "worktreePath" | "worktreeRemovedAt">,
  now: Date,
): boolean {
  if (session.worktreePath || session.worktreeRemovedAt) return false;
  return !folderPending(record, session, now);
}

/**
 * `worktree_owner_<session>`: where a version before `FactoryItem.worktree` kept the record, as
 * a nudge. Read once, for items in flight during the upgrade (`upgradeWorktreeOwner`).
 */
const OWNER_NUDGE = "worktree_owner_";

/**
 * An item read from the projection with its worktree record where it belongs: one an earlier
 * version kept as a nudge moves to `worktree`, and the nudge goes. The item's next write saves
 * it that way, so each item is read like this once.
 */
export function upgradeWorktreeOwner(item: FactoryItem): FactoryItem {
  const key = Object.keys(item.nudges ?? {}).find((k) => k.startsWith(OWNER_NUDGE));
  if (!key) return item;
  const { [key]: since, ...nudges } = item.nudges;
  const sessionId = key.slice(OWNER_NUDGE.length);
  const worktree = item.worktree ?? (sessionId && since ? worktreeHeldBy(sessionId, since) : null);
  return { ...item, nudges, worktree };
}
