import type { FactoryItem, FactoryLoop, Project, Session } from "@codefactory/contracts";
import { errorMessage } from "../errors";
import { runnerErrorCode } from "../runner-port";
import { letGoReviewer } from "./cleanup";
import { baseBranchOf, type FactoryContext } from "./context";
import type { FactoryPr } from "./github-port";
import { markStuck } from "./outcomes";
import { recheckOf, withoutRecheckRequest } from "./recheck";
import { RESET_DUE, REVIEW_RESET } from "./review-environment";
import { INTEGRATE_WORK_KEY_PREFIX, isBusy, type WorkPlace } from "./sessions";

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

/**
 * `reviewer_superseded_<session>`: that reviewer was mid-turn in the work's worktree when an
 * integrator needed it. Its turn was stopped and it was let go: its review was of a head that
 * was about to change.
 */
export const REVIEWER_SUPERSEDED = "reviewer_superseded_";

/** What stands in the way of an agent taking the work's worktree over, if anything. */
export type TakeOver =
  /** It may start there, or create one: `place` says which. */
  | { place: WorkPlace }
  /** A turn or a gate is running in the worktree: it waits, with this note. */
  | { waiting: string }
  /** The worktree couldn't be brought to the pull request's head: the item stopped. */
  | { stopped: FactoryLoop };

/**
 * Ready the work's worktree for an agent that takes the pull request over (an integrator). A
 * reviewer mid-turn there is stopped and let go, and a gate run on the head being replaced is
 * cancelled; a gate run on another head, or any other agent's turn, is waited for. Before its first turn the folder
 * is fetched and, when it isn't on the pull request's branch at its head or has uncommitted
 * changes, checkpointed and reset there (`workspace.reset`, which does nothing when there is no
 * need). When the runner refuses the reset or it fails, the item stops for a person. With no
 * worktree on disk, the agent creates one on the pull request's branch.
 */
export async function takeOverWorktree(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  pr: FactoryPr,
): Promise<TakeOver> {
  // A gate run on the head the agent is about to replace is of no more use: it is cancelled.
  // One on any other head is waited for.
  const gateHead = ctx.gateRuns.headOf(item.id);
  if (gateHead !== null) {
    if (gateHead !== pr.headSha)
      return { waiting: "waiting for the gates running in its worktree" };
    ctx.gateRuns.cancel(ctx, item.id);
  }
  const found = workWorktree(ctx, project, item);
  if (!found) return { place: workPlace(ctx, project, item, pr) };
  const inIt = ctx.repo.inFolder(found.path).filter((s) => s.projectId === project.id);
  // Anyone else mid-turn there (never the item's reviewer) is waited for.
  if (inIt.some((s) => isBusy(s) && s.id !== item.reviewerSessionId)) {
    return { waiting: "waiting for the agent working in its worktree to end its turn" };
  }
  // A reviewer mid-turn there reviews a head that is about to change: its turn is stopped and
  // it is let go, superseded by the agent taking over. The next review is of the new head.
  const reviewer = inIt.find((s) => s.id === item.reviewerSessionId && isBusy(s));
  if (reviewer) {
    await ctx.sessions.stop(reviewer.id);
    const at = ctx.now().toISOString();
    ctx.store.updateItem(item.id, (i) =>
      i.reviewerSessionId === reviewer.id
        ? {
            ...i,
            ...letGoReviewer(i),
            nudges: {
              ...withoutRecheckRequest(i.nudges),
              [`${REVIEWER_SUPERSEDED}${reviewer.id}`]: at,
            },
          }
        : i,
    );
    ctx.log?.(`factory: ${item.id}: reviewer ${reviewer.id} stopped, superseded by an integrator`);
  }
  try {
    await ctx.runnerOf(found.owner.id).request(
      {
        name: "workspace.reset",
        cwd: found.path,
        sessionId: found.owner.id,
        ref: pr.headSha ?? `origin/${pr.headBranch}`,
        fetch: true,
        branch: pr.headBranch,
        whenNeeded: true,
      },
      RESET_MS,
    );
  } catch (error) {
    const code = runnerErrorCode(error);
    if (code === "turn_running" || code === "check_running") {
      return { waiting: "waiting for its worktree to be free" };
    }
    return { stopped: resetFailed(ctx, loop, item, error, "an agent to take it over") };
  }
  return { place: workPlace(ctx, project, item, pr) };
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

/**
 * Whether an integrator that took the pull request over is mid-turn. No reviewer starts in the
 * work's worktree meanwhile: the head is about to change, and the review is of the head the
 * integrator leaves.
 */
export function integratorAtWork(ctx: FactoryContext, item: FactoryItem): boolean {
  const agent = item.builderSessionId ? ctx.repo.find(item.builderSessionId)?.session : undefined;
  return Boolean(agent?.workKey.startsWith(INTEGRATE_WORK_KEY_PREFIX) && isBusy(agent));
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
