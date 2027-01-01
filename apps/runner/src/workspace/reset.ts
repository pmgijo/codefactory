import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import type {
  RunnerCommandOf,
  RunnerCommandResult,
  WorkspaceResetRelation,
} from "@codefactory/contracts";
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
 *
 * A checkpoint keeps files, not commits. Asked to lose no commit (`keepCommitsAs`), the reset
 * looks at how the worktree's commit stands to the target first: behind it is a fast-forward;
 * ahead of it (commits never pushed) nothing is touched; diverged, the worktree's commit is kept
 * under `refs/codefactory/set-aside/<name>/<n>` before the reset.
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
  // How the worktree's commit stands to the commit asked for, when no commit may be lost.
  const relation = cmd.keepCommitsAs ? await relationOf(cwd, before, target) : undefined;
  // It has commits that were never pushed: nothing is touched. Whoever made them pushes them.
  if (relation === "ahead") {
    const count = await gitText(cwd, ["rev-list", "--count", `${target}..${before}`]);
    return { head: before, changed: false, relation, ahead: Math.max(1, Number(count.trim())) };
  }
  // Already where it should be: nothing to keep and nothing to move.
  if (cmd.whenNeeded && !changed) {
    return { head: before, changed: false, ...(relation ? { relation } : {}) };
  }
  // A branch another worktree has checked out (the project's own checkout, say) is never taken:
  // older git (before 2.44) lets `checkout -B` move it anyway, so it is checked here first.
  if (offBranch && cmd.branch && (await branchElsewhere(cwd, cmd.branch))) {
    throw new CommandError(
      "branch_checked_out",
      `${cmd.branch} is checked out in another worktree`,
    );
  }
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
  // Diverged: the worktree has commits the target lacks. A checkpoint keeps the files, not the
  // commits, so the commit itself is kept under a ref of its own before anything moves. A reset
  // that can't keep it doesn't run.
  const setAside =
    relation === "diverged" && cmd.keepCommitsAs
      ? await keepCommit(cwd, cmd.keepCommitsAs, before)
      : undefined;

  if (offBranch && cmd.branch) {
    // Onto the branch asked for, at the commit (no other worktree has it, checked above).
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
    ...(relation ? { relation } : {}),
    ...(setAside ? { setAside } : {}),
  };
}

/** How the commit the worktree is at stands to the commit a reset was asked for. */
async function relationOf(
  cwd: string,
  head: string,
  target: string,
): Promise<WorkspaceResetRelation> {
  if (head === target) return "same";
  const isAncestor = (a: string, b: string) => gitOk(cwd, ["merge-base", "--is-ancestor", a, b]);
  if (await isAncestor(head, target)) return "behind";
  if (await isAncestor(target, head)) return "ahead";
  return "diverged";
}

/** Where commits a reset would otherwise drop are kept: `refs/codefactory/set-aside/<name>/<n>`. */
export const SET_ASIDE_REFS = "refs/codefactory/set-aside";

/**
 * Keep `commit` under the next free `refs/codefactory/set-aside/<name>/<n>`, so it stays
 * reachable (git never prunes it) and can be named. The same commit kept before is not kept
 * twice: its ref is returned.
 */
async function keepCommit(
  cwd: string,
  name: string,
  commit: string,
): Promise<{ ref: string; commit: string }> {
  const prefix = `${SET_ASIDE_REFS}/${name}/`;
  const listed = await gitText(cwd, ["for-each-ref", "--format=%(refname) %(objectname)", prefix]);
  const kept = listed
    .split("\n")
    .map((line) => line.trim().split(" "))
    .filter((p): p is [string, string] => p.length === 2 && Boolean(p[0]));
  const same = kept.find(([, sha]) => sha === commit);
  if (same) return { ref: same[0], commit };
  const numbers = kept.map(([ref]) => Number(ref.slice(prefix.length))).filter(Number.isInteger);
  const ref = `${prefix}${Math.max(0, ...numbers) + 1}`;
  // `""` as the old value: created only if it doesn't exist, never moved from under someone.
  await git(cwd, ["update-ref", "-m", "codefactory set aside before a reset", ref, commit, ""]);
  return { ref, commit };
}

/** Whether a worktree other than `cwd` has `branch` checked out. */
async function branchElsewhere(cwd: string, branch: string): Promise<boolean> {
  const out = await gitText(cwd, ["worktree", "list", "--porcelain"]).catch(() => "");
  const same = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);
  const here = same(await realpath(cwd).catch(() => cwd));
  for (const block of out.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/);
    if (!lines[0]?.startsWith("worktree ")) continue;
    if (!lines.includes(`branch refs/heads/${branch}`)) continue;
    const path = lines[0].slice("worktree ".length);
    if (same(await realpath(path).catch(() => path)) !== here) return true;
  }
  return false;
}
