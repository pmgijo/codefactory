import { z } from "zod";
import { Id, Timestamp } from "./common";

/**
 * Where a factory item's one worktree is (§10.1, One worktree per piece of work) when it is not
 * its current builder's own: the session that created it when the work had none (a reviewer of
 * a revert opened through the API, or of work whose author is gone), or a pull request agent
 * that was let go while its worktree was still on disk. Every later agent on the work starts in
 * that worktree instead of making a second one, and cleanup keeps the session until the item is
 * finished.
 */
export const FactoryItemWorktree = z.object({
  /**
   * The session the worktree belongs to. Its folder, and whether it is still on disk, are always
   * read from that session (`worktreePath`, `worktreeRemovedAt`), also once it is archived: a
   * session starts in the background, so its folder isn't known yet when it is recorded here.
   */
  sessionId: Id,
  /** When it was recorded as the work's. */
  since: Timestamp,
});
export type FactoryItemWorktree = z.infer<typeof FactoryItemWorktree>;
