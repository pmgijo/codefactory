import type {
  FactoryItem,
  FactoryLoop,
  FactorySetAsideFor,
  Project,
  Session,
} from "@codefactory/contracts";
import { errorMessage } from "../errors";
import { resetKeepsCommits, runnerErrorCode } from "../runner-port";
import type { FactoryContext } from "./context";
import type { FactoryPr } from "./github-port";
import { stoppedSinceNudge } from "./idle";
import { markStuck } from "./outcomes";
import {
  keepCommitsName,
  pushUnpushedPrompt,
  type ResetAnswer,
  recordSetAside,
  resetOutcome,
} from "./set-aside";
import { claimSlot } from "./slots";

/**
 * Bringing a work's worktree to its pull request's head in place (§10.1, One worktree per piece
 * of work), without losing a commit. The runner looks at how the worktree's commit stands to
 * the head before it touches anything (`workspace.reset` with `keepCommitsAs`):
 * - behind it, or at it: a fast-forward, after a checkpoint of what was there;
 * - ahead of it (commits never pushed): nothing is reset, and the work's agent is asked to push;
 * - diverged: its commit is kept as `refs/codefactory/set-aside/<item>/<n>` first, then it is
 *   reset; the item records that ref, and the agent's next brief names it (`set-aside.ts`).
 */

/** How long the runner gets to reset a worktree (a fetch, a checkpoint and a checkout). */
export const RESET_MS = 15 * 60_000;

/** `push_asked_<head>`: the work's agent was asked to push its commits, for that head. */
export const PUSH_ASKED = "push_asked_";
const pushAskedKey = (pr: Pick<FactoryPr, "headSha">) => `${PUSH_ASKED}${pr.headSha ?? "unknown"}`;

export interface ResetRequest {
  /** The worktree's folder and the session its checkpoints are kept under. */
  place: { path: string; owner: Session };
  /** The session that works there now and can push: the work's agent. */
  agent: Session | undefined;
  why: FactorySetAsideFor;
  /** What the reset is for, in the words of a stop ("a clean review"). */
  what: string;
  /** Put the worktree on the pull request's branch (for an agent that pushes from it). */
  onBranch?: boolean;
  /** Reset only when it isn't at the head, or has uncommitted changes. */
  whenNeeded?: boolean;
}

/** How a reset to the pull request's head ended. */
export type ResetResult =
  /** The worktree is at the commit asked for (`head` says where). */
  | { kind: "done"; head: string }
  /** A turn or a check is in the folder: tried again on the next pass. */
  | { kind: "busy" }
  /** It has commits that were never pushed: its agent was asked to push, and it waits. */
  | { kind: "ahead"; note: string }
  /** It couldn't be done: the item stopped for a person. */
  | { kind: "stopped"; loop: FactoryLoop };

/** The runner refused to reset the work's worktree, or the reset failed: a person looks. */
export function resetFailed(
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
 * Bring the work's worktree to the pull request's head, losing no commit. Never called while a
 * turn is known to run there; the runner refuses under one too (`busy`).
 */
export async function resetToHead(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  pr: FactoryPr,
  req: ResetRequest,
): Promise<ResetResult> {
  // Its agent was asked to push for this head and may still be at it: no reset is tried, and
  // the runner isn't asked again, until it has stopped (`idle.ts`).
  const asked = item.nudges[pushAskedKey(pr)];
  if (asked && req.agent && !stoppedSinceNudge(req.agent, asked, ctx.now(), loop.tuning)) {
    return { kind: "ahead", note: item.note ?? "Waiting for its agent to push its commits" };
  }
  // No reset reaches a runner that can't compare the two commits: one built before
  // `keepCommitsAs` ignores it and resets whatever is there. Nothing is sent, nothing is
  // reset, and the item stops for a person.
  const runner = ctx.runnerOf(req.place.owner.id);
  if (!resetKeepsCommits(runner)) {
    const error = new Error(
      runner.isConnected()
        ? "the runner is from an earlier version and could drop commits that were never pushed (restart CodeFactory's runner). Nothing was reset"
        : "the runner is not connected. Nothing was reset",
    );
    return { kind: "stopped", loop: resetFailed(ctx, loop, item, error, req.what) };
  }
  let reset: ResetAnswer;
  try {
    reset = await runner.request(
      {
        name: "workspace.reset",
        cwd: req.place.path,
        sessionId: req.place.owner.id,
        ref: pr.headSha ?? `origin/${pr.headBranch}`,
        fetch: true,
        ...(req.onBranch ? { branch: pr.headBranch } : {}),
        ...(req.whenNeeded ? { whenNeeded: true } : {}),
        keepCommitsAs: keepCommitsName(item),
      },
      RESET_MS,
    );
  } catch (error) {
    const code = runnerErrorCode(error);
    if (code === "turn_running" || code === "check_running") return { kind: "busy" };
    return { kind: "stopped", loop: resetFailed(ctx, loop, item, error, req.what) };
  }
  const outcome = resetOutcome(reset);
  if (outcome.kind === "unknown") {
    // A runner from before the option resets without looking at the commits it drops.
    const error = new Error(
      "the runner didn't say whether the worktree had commits of its own (restart CodeFactory's runner)",
    );
    // Whatever it moved is still in the checkpoint it took: say where.
    recordSetAside(ctx, item, reset, req.why);
    return { kind: "stopped", loop: resetFailed(ctx, loop, item, error, req.what) };
  }
  if (outcome.kind === "ahead") {
    return askToPush(ctx, project, loop, item, pr, req, outcome.count);
  }
  recordSetAside(ctx, item, reset, req.why);
  return { kind: "done", head: reset.head };
}

/**
 * The worktree is ahead of the pull request's head: it holds commits that were never pushed.
 * Nothing was reset. The work's agent is asked to push them, once per head; when it has been
 * asked and its turn is over with the worktree still ahead, or there is no agent to ask, the
 * item stops for a person. Until then the item waits, with a note that says why.
 */
async function askToPush(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  pr: FactoryPr,
  req: ResetRequest,
  count: number,
): Promise<ResetResult> {
  const n = `${count} commit${count === 1 ? "" : "s"}`;
  const key = pushAskedKey(pr);
  const asked = item.nudges[key];
  const agent = req.agent;
  const stop = (why: string): ResetResult => ({
    kind: "stopped",
    loop: markStuck(
      ctx,
      loop,
      item,
      `The work's worktree has ${n} that were never pushed, so it wasn't reset for ${req.what}: ${why}`,
      "Push or remove those commits in the worktree, then retry the item. Nothing was reset, so they are still on its branch.",
    ),
  });
  if (!agent || agent.archivedAt || agent.status === "failed" || agent.status === "stopped") {
    return stop("no agent of the work can push them");
  }
  // Asked already, and it has stopped since (checked before the reset was tried): the worktree
  // is still ahead of the same head, so the commits were not pushed.
  if (asked) return stop("its agent was asked to push them and didn't");
  // Waking an agent between turns takes a free agent, as a rebase request does.
  if (!claimSlot(ctx, project, "repair", `repair:${item.id}`, { wake: agent.id })) {
    const note = `Its worktree has ${n} that were never pushed: waiting for a free agent to push them`;
    setNote(ctx, item, note);
    return { kind: "ahead", note };
  }
  try {
    await ctx.sessions.message(agent.id, pushUnpushedPrompt(item, count, req.why));
  } catch (error) {
    ctx.log?.(`factory: ${item.id}: asking to push: ${errorMessage(error)}`);
    return { kind: "ahead", note: waitingNote(n, req.what) };
  }
  const at = ctx.now().toISOString();
  const note = waitingNote(n, req.what);
  ctx.store.updateItem(item.id, (i) => ({ ...i, note, nudges: { ...i.nudges, [key]: at } }));
  return { kind: "ahead", note };
}

const waitingNote = (n: string, what: string) =>
  `Its worktree has ${n} that were never pushed: its agent was asked to push them before ${what}`;

function setNote(ctx: FactoryContext, item: FactoryItem, note: string): void {
  if (item.note !== note) ctx.store.updateItem(item.id, (i) => ({ ...i, note }), { touch: false });
}
