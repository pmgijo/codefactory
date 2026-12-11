import { type ArchiveSessionResponse, isActiveSession, type Session } from "@codefactory/contracts";

/** Which sessions "Select" picks in a project's Sessions tab. */
export type BulkPick = "finished" | "idle" | "all";

/** Days without activity after which a session counts as idle for `BulkPick` `idle`. */
export const IDLE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a session can be archived in bulk: an agent session, not archived, and not working,
 * about to, or waiting on the user (`isActiveSession`), which bulk archive never cuts off.
 */
export function canBulkArchive(session: Session): boolean {
  return session.role === "agent" && !session.archivedAt && !isActiveSession(session);
}

/**
 * Whether `session` is one `pick` selects: `finished` is a PR merged or closed, or a session
 * that ended (completed, stopped or failed); `idle` is no activity for `IDLE_DAYS`; `all` is
 * every session bulk archive can take.
 */
export function matchesPick(session: Session, pick: BulkPick, now: number): boolean {
  if (!canBulkArchive(session)) return false;
  if (pick === "all") return true;
  if (pick === "idle") return now - Date.parse(session.updatedAt) >= IDLE_DAYS * DAY_MS;
  const prDone = session.pr?.state === "merged" || session.pr?.state === "closed";
  return (
    prDone ||
    session.status === "completed" ||
    session.status === "stopped" ||
    session.status === "failed"
  );
}

/** What a bulk archive did, session by session. */
export interface BulkArchiveResult {
  /** Archived, worktree removed or none to remove. */
  archived: string[];
  /** Archived, but the worktree was kept (uncommitted changes) or couldn't be removed yet. */
  keptWorktree: string[];
  /** The archive call failed; the session isn't archived. */
  failed: Array<{ id: string; message: string }>;
}

/**
 * Archive `ids` one call per session (the Archive button's call, never forced), at most
 * `concurrency` at a time, reporting progress after each. Errors never stop the batch.
 */
export async function runBulkArchive(
  ids: readonly string[],
  archive: (id: string) => Promise<ArchiveSessionResponse>,
  opts: { concurrency?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<BulkArchiveResult> {
  const result: BulkArchiveResult = { archived: [], keptWorktree: [], failed: [] };
  const queue = [...ids];
  let done = 0;
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      try {
        const { worktree } = await archive(id);
        const kept = worktree.status === "kept_changes" || worktree.status === "failed";
        (kept ? result.keptWorktree : result.archived).push(id);
      } catch (error) {
        result.failed.push({ id, message: error instanceof Error ? error.message : String(error) });
      }
      opts.onProgress?.(++done, ids.length);
    }
  };
  const lanes = Math.max(1, Math.min(opts.concurrency ?? 2, ids.length));
  await Promise.all(Array.from({ length: lanes }, worker));
  return result;
}

/** The toast's one-line summary of a bulk archive. */
export function bulkArchiveSummary(r: BulkArchiveResult): string {
  const n = r.archived.length + r.keptWorktree.length;
  const parts = [`Archived ${n} session${n === 1 ? "" : "s"}`];
  if (r.keptWorktree.length) {
    parts.push(`${r.keptWorktree.length} kept their worktree (uncommitted changes or in use)`);
  }
  if (r.failed.length) parts.push(`${r.failed.length} couldn't be archived`);
  return parts.join("; ");
}
