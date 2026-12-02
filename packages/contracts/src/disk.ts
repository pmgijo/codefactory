import { z } from "zod";
import { Id, Timestamp } from "./common";

/**
 * Disk space and finished worktrees (§9 Worktree cleanup): how much room is left where the
 * worktrees live, which worktrees are finished (their pull request merged or closed, or idle for
 * the cleanup's days), and how much they hold. CodeFactory proposes cleaning them up when space
 * runs low; a person (or Chief, asked by one) chooses which, and the cleanup goes through the
 * same safe archive as the Archive button: uncommitted changes keep a worktree.
 */

/** Why a worktree counts as finished. */
export const CleanupReason = z.enum(["pr_merged", "pr_closed", "idle"]);
export type CleanupReason = z.infer<typeof CleanupReason>;

export const CleanupCandidate = z.object({
  sessionId: Id,
  projectId: Id,
  title: z.string(),
  reason: CleanupReason,
  /** The pull request it was for, when it had one. */
  prNumber: z.int().positive().nullable(),
  /** Days since the session last changed. */
  idleDays: z.int().nonnegative(),
  /** What the worktree holds on disk; null until measured, or where it can't be (another machine). */
  sizeBytes: z.number().nonnegative().nullable(),
});
export type CleanupCandidate = z.infer<typeof CleanupCandidate>;

/** `GET /api/disk`. */
export const DiskStatus = z.object({
  /** The folder the worktrees are in, and its disk. */
  path: z.string(),
  freeBytes: z.number().nonnegative(),
  totalBytes: z.number().nonnegative(),
  /** Free space is under either threshold of the settings (`worktrees.lowDisk*`). */
  low: z.boolean(),
  thresholds: z.object({ minFreeBytes: z.number().nonnegative(), minFreePercent: z.number() }),
  candidates: z.array(CleanupCandidate),
  /** Their measured sizes added up; the candidates not measured yet aren't in it. */
  candidatesBytes: z.number().nonnegative(),
  /** Some candidates are still being measured. */
  measuring: z.boolean(),
  checkedAt: Timestamp,
});
export type DiskStatus = z.infer<typeof DiskStatus>;

/** `POST /api/disk/cleanup`: the finished worktrees a person chose. */
export const DiskCleanupRequest = z.object({
  sessionIds: z.array(Id).min(1).max(500),
});
export type DiskCleanupRequest = z.infer<typeof DiskCleanupRequest>;

/** What a cleanup did, session by session. */
export const DiskCleanupResult = z.object({
  removed: z.array(z.object({ sessionId: Id, freedBytes: z.number().nonnegative().nullable() })),
  /** Kept, with why: uncommitted changes, still in use, not finished, or the removal failed. */
  kept: z.array(z.object({ sessionId: Id, reason: z.string() })),
  /** The measured sizes of the removed worktrees, added up. */
  freedBytes: z.number().nonnegative(),
});
export type DiskCleanupResult = z.infer<typeof DiskCleanupResult>;
