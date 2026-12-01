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

/**
 * Why the work's worktree was reset in place: for a review, for the pull request gates, or for
 * an agent that took the pull request over (`takeover`).
 */
export const FactorySetAsideFor = z.enum(["review", "gates", "takeover"]);
export type FactorySetAsideFor = z.infer<typeof FactorySetAsideFor>;

/**
 * What a reset of the work's worktree moved aside (§10.1, One worktree per piece of work), until
 * the work's agent has been told. The runner takes a checkpoint before it resets, so the files
 * that were there, uncommitted ones included, are kept under that checkpoint's ref. The agent's
 * next brief names it, and the record is cleared once that brief is sent.
 */
export const FactorySetAside = z.object({
  /** The checkpoint's ref (`refs/codefactory/checkpoints/<session>/<n>`). */
  ref: z.string().min(1).max(300),
  /** The checkpoint's commit. */
  commit: z.string().min(1),
  /** The commit the worktree was reset to (the pull request's head then). */
  head: z.string().min(1),
  for: FactorySetAsideFor,
  /**
   * The worktree had commits the pull request's head lacks (it had diverged): the commit it was
   * at, kept as `refs/codefactory/set-aside/<item>/<n>` before the reset. A checkpoint keeps
   * files, not commits, so this is what keeps them. Absent when it had none of its own.
   */
  commits: z.object({ ref: z.string().min(1).max(300), commit: z.string().min(1) }).optional(),
  at: Timestamp,
});
export type FactorySetAside = z.infer<typeof FactorySetAside>;
