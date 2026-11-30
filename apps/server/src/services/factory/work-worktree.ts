import type { FactoryItem, FactoryLoop, Project, Session } from "@codefactory/contracts";
import { errorMessage } from "../errors";
import { runnerErrorCode } from "../runner-port";
import { baseBranchOf, type FactoryContext } from "./context";
import type { FactoryPr } from "./github-port";
import { markStuck } from "./outcomes";
import { recheckOf } from "./recheck";
import { RESET_DUE, REVIEW_RESET } from "./review-environment";
import { isBusy, type WorkPlace } from "./sessions";

/**
 * One worktree per piece of work (§10.1). Every agent on the same work uses that work's one
 * worktree: its builder's, or the one whichever session first needed one created. This says
 * where it is, and resets it in place when a review must start from a clean tree, instead of
 * making a second worktree beside it.
 */

/** How long the runner gets to reset a worktree (a fetch, a checkpoint and a checkout). */
const RESET_MS = 15 * 60_000;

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

function ownerId(item: Pick<FactoryItem, "nudges">): string | null {
  const key = Object.keys(item.nudges).find((k) => k.startsWith(OWNER));
  return key ? key.slice(OWNER.length) : null;
}

/** The work's worktree on disk, and the session a checkpoint of it is kept under. */
export interface WorkWorktree {
  path: string;
  owner: Session;
}

/**
 * The work's worktree, when one is on disk: the folder of the item's PR agent, of the session
 * recorded as having created it, or of its reviewer. A session that created it has it as
 * `worktreePath`; one that joined it works there (`cwd`)
 * without owning it. Null when none is on disk: nobody made one yet, or cleanup removed it.
 */
export function workWorktree(
  ctx: FactoryContext,
  project: Project,
  item: FactoryItem,
): WorkWorktree | null {
  const ids = [...new Set([item.builderSessionId, ownerId(item), item.reviewerSessionId])];
  const sessions = ids
    .map((id) => (id ? ctx.repo.find(id)?.session : undefined))
    .filter((s): s is Session => s !== undefined && !s.archivedAt);
  for (const owner of sessions) {
    if (owner.worktreePath && !owner.worktreeRemovedAt) return { path: owner.worktreePath, owner };
  }
  for (const owner of sessions) {
    // It joined another session's worktree: that folder is the work's.
    if (!owner.worktreePath && owner.cwd && owner.cwd !== project.path) {
      return { path: owner.cwd, owner };
    }
  }
  return null;
}

/**
 * Where a session that joins the work starts: in its worktree when one is on disk, else in one
 * it creates on the pull request's own branch (which the caller then records as the work's).
 */
export function workPlace(
  ctx: FactoryContext,
  project: Project,
  item: FactoryItem,
  pr: Pick<FactoryPr, "headBranch">,
): WorkPlace {
  const place = workWorktree(ctx, project, item);
  const base = baseBranchOf(project);
  if (!place) return { create: { headBranch: pr.headBranch, baseBranch: base } };
  return { path: place.path, baseBranch: place.owner.baseBranch ?? base };
}

/** The runner refused to reset the work's worktree, or the reset failed: a person looks. */
function resetFailed(
  ctx: FactoryContext,
  loop: FactoryLoop,
  item: FactoryItem,
  error: unknown,
  what: string,
): FactoryLoop {
  const why =
    runnerErrorCode(error) === "bad_request"
      ? "the runner is from an earlier version and can't reset a worktree (restart CodeFactory's runner)"
      : errorMessage(error);
  return markStuck(
    ctx,
    loop,
    item,
    `The work's worktree couldn't be reset for ${what}: ${why}`,
    "Fix the cause and retry the item. CodeFactory makes no second worktree for the same work.",
  );
}

/** Whether the verify step is about to start a reviewer session (not message one it has). */
export function reviewerToStart(ctx: FactoryContext, item: FactoryItem): boolean {
  // A verdict with no re-check owed needs no reviewer.
  if (item.review && !recheckOf(item)) return false;
  // Nobody on record: a fresh one takes the review, or the re-check that is owed.
  if (!item.reviewerSessionId) return true;
  // The reviewer on record is at its review, or is messaged to look again.
  if (!item.review) return false;
  // A re-check goes to a fresh reviewer only when the one on record can't take a message.
  const reviewer = ctx.repo.find(item.reviewerSessionId)?.session;
  return !reviewer || reviewer.status === "failed" || Boolean(reviewer.archivedAt);
}

/**
 * Before a reviewer starts in a worktree where a reviewer's environment couldn't verify the
 * change twice (`RESET_DUE`): reset it in place. A review resumed for any other reason shares the
 * worktree as it is, so a builder's unpushed work is never moved for it. The runner takes a
 * checkpoint first, sets tracked files to the pull request's head and removes
 * untracked files; ignored files stay. Null when the review may start. When the runner refuses
 * the reset or it fails, the item stops for a person: no fresh worktree is made instead.
 */
export async function resetForReview(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  pr: FactoryPr,
): Promise<FactoryLoop | null> {
  if (!item.nudges[RESET_DUE]) return null;
  const done = () => {
    const at = ctx.now().toISOString();
    ctx.store.updateItem(
      item.id,
      (i) => {
        const { [RESET_DUE]: _due, ...nudges } = i.nudges;
        return { ...i, nudges: { ...nudges, [REVIEW_RESET]: at } };
      },
      { touch: false },
    );
    return null;
  };
  const place = workWorktree(ctx, project, item);
  // Nothing on disk to reset: the worktree the review gets is new, and so clean.
  if (!place) return done();
  // Never under a turn or a check: the runner refuses too, and the review waits for it.
  if (isBusy(place.owner) || ctx.gateRuns.isRunning(item.id)) {
    const note = "Waiting for the work's worktree to be free, to reset it for a clean review";
    if (item.note !== note)
      ctx.store.updateItem(item.id, (i) => ({ ...i, note }), { touch: false });
    return loop;
  }
  try {
    await ctx.runnerOf(place.owner.id).request(
      {
        name: "workspace.reset",
        cwd: place.path,
        sessionId: place.owner.id,
        ref: pr.headSha ?? `origin/${pr.headBranch}`,
        fetch: true,
      },
      RESET_MS,
    );
  } catch (error) {
    const code = runnerErrorCode(error);
    // Someone took a turn or started a check in it since: not a failure, tried on the next pass.
    if (code === "turn_running" || code === "check_running") return loop;
    return resetFailed(ctx, loop, item, error, "a clean review");
  }
  return done();
}
