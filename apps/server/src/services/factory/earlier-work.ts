import type { FactoryItem } from "@codefactory/contracts";
import type { SessionRepo } from "../sessions/repo";

/**
 * A retried item's earlier attempt (§10.1, Stopped work): a rebuild with no open pull request
 * starts a fresh builder in a fresh worktree from the default branch, so the earlier builder's
 * work, committed or not, would be lost to it. The retry records where that work is, and the
 * fresh builder's brief points to it to carry over what is right (`prompts.ts`). The earlier
 * branch and worktree are left as they are: cleanup keeps a worktree with uncommitted changes, and
 * a branch, when it archives the earlier session.
 */

/** The earlier builder's branch. */
export const EARLIER_WORK_BRANCH = "earlier_work_branch";
/** The earlier builder's worktree, while it was on disk at the retry. */
export const EARLIER_WORK_PATH = "earlier_work_path";

/** The nudges that point a retry's fresh builder to the earlier builder's work, if it did any. */
export function earlierWorkNudges(
  repo: Pick<SessionRepo, "find" | "turnCount">,
  item: Pick<FactoryItem, "builderSessionId">,
): Record<string, string> {
  const builder = item.builderSessionId ? repo.find(item.builderSessionId)?.session : undefined;
  // One that never ran a turn did no work.
  if (!builder?.branch || repo.turnCount(builder.id) === 0) return {};
  const path = builder.worktreePath && !builder.worktreeRemovedAt ? builder.worktreePath : null;
  return {
    [EARLIER_WORK_BRANCH]: builder.branch,
    ...(path ? { [EARLIER_WORK_PATH]: path } : {}),
  };
}
