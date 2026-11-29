import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { RunnerCommandOf, RunnerCommandResult } from "@codefactory/contracts";
import { CommandError } from "../errors";
import { createCheckpoint, nextCheckpointIndex, topLevel } from "../git/checkpoints";
import { cwdMissing, git, gitOk, gitText } from "../git/exec";
import type { CheckRunner } from "./checks";
import { isManagedWorktreePath } from "./trash";
import type { WorkspaceContext } from "./worktree";

/**
 * `workspace.reset` (§10.1, One worktree per piece of work): bring a work's worktree back to a
 * commit in place, instead of making a second worktree beside it. A checkpoint of what is there
 * comes first, so nothing is lost. Then its branch and tracked files go to the commit and
 * untracked files are removed. Ignored files stay: dependencies and build caches are never wiped.
 */

/** What the reset needs to know about the runner's sessions and checks. */
export interface ResetGuards {
  /** Sessions hosted in `cwd` that have a turn running now. */
  turnsIn: (cwd: string) => string[];
  checks: Pick<CheckRunner, "runningIn">;
}

const LONG = { timeoutMs: 10 * 60_000 };

export async function resetWorkspace(
  cmd: RunnerCommandOf<"workspace.reset">,
  ctx: Pick<WorkspaceContext, "home" | "emit">,
  guards: ResetGuards,
): Promise<RunnerCommandResult<"workspace.reset">> {
  const cwd = resolve(cmd.cwd);
  if (!existsSync(cwd)) throw cwdMissing(cwd);
  // Only a worktree CodeFactory made is ever reset: never the project's own checkout.
  if (!isManagedWorktreePath(ctx.home, cwd)) {
    throw new CommandError("not_a_worktree", `${cwd} is not a CodeFactory worktree`);
  }
  const top = await topLevel(cwd).catch(() => {
    throw new CommandError("not_a_worktree", `${cwd} is not a git worktree`);
  });
  if (top !== cwd) {
    throw new CommandError("not_a_worktree", `${cwd} is not the top of its worktree`);
  }
  // Before anything is touched: nobody may be working in the folder.
  const turns = guards.turnsIn(cwd);
  if (turns.length > 0) {
    throw new CommandError("turn_running", "An agent's turn is running in the worktree");
  }
  if (guards.checks.runningIn(cwd)) {
    throw new CommandError("check_running", "A check is running in the worktree");
  }
  if (cmd.fetch && (await gitOk(cwd, ["remote", "get-url", "origin"]))) {
    await git(cwd, ["fetch", "--prune", "origin"], { timeoutMs: 120_000 });
  }
  const target = await gitText(cwd, ["rev-parse", "--verify", "--quiet", `${cmd.ref}^{commit}`])
    .then((sha) => sha.trim())
    .catch(() => "");
  if (!target) throw new CommandError("not_found", `Commit ${cmd.ref} not found`);

  const before = (await gitText(cwd, ["rev-parse", "HEAD"])).trim();
  const dirty = (await gitText(cwd, ["status", "--porcelain"])).trim() !== "";
  // "HEAD" when detached, which is no branch an agent could push from.
  const current = (await gitText(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  const offBranch = cmd.branch !== undefined && current !== cmd.branch;
  const changed = dirty || before !== target || offBranch;
  // Already where it should be: nothing to keep and nothing to move.
  if (cmd.whenNeeded && !changed) return { head: before, changed: false };
  // What is there now, uncommitted and untracked files included, kept under the session's
  // checkpoints. A reset that can't take it doesn't run.
  const index = await nextCheckpointIndex(cwd, cmd.sessionId);
  const cp = await createCheckpoint(cwd, cmd.sessionId, index);
  ctx.emit({
    kind: "checkpoint.created",
    sessionId: cmd.sessionId,
    index: cp.index,
    ref: cp.ref,
    commit: cp.commit,
  });

  if (offBranch && cmd.branch) {
    // Onto the branch asked for, at the commit. Git refuses a branch another worktree has
    // checked out, and nothing is moved then.
    await git(cwd, ["checkout", "--force", "-B", cmd.branch, target], LONG);
  } else {
    // The branch stays checked out and moves to the commit; a detached worktree stays detached.
    await git(cwd, ["reset", "--hard", target], LONG);
  }
  // Untracked files and folders go; ignored ones (no `-x`) stay.
  await git(cwd, ["clean", "-fd"], LONG);
  const head = await gitText(cwd, ["rev-parse", "HEAD"]);
  return {
    head: head.trim(),
    checkpoint: { index: cp.index, ref: cp.ref, commit: cp.commit },
    changed,
  };
}
