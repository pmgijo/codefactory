import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { RunnerCommandOf, RunnerCommandResult } from "@codefactory/contracts";
import { CommandError } from "../errors";
import { topLevel } from "../git/checkpoints";
import { git, gitOk, gitText } from "../git/exec";
import { endProcessesInside } from "../process/worktree-processes";
import type { CheckRunner } from "./checks";
import { readProjectConfig } from "./project-config";
import { pruneWorktrees, worktreeState } from "./removal";
import { runSetup } from "./setup";
import { discardFolder } from "./trash";
import type { WorkspaceContext } from "./worktree";

/**
 * The default-branch guard's worktree (§10.1): one per project, detached at the default branch's
 * head, where a gate is run to see whether it fails there too. It holds no work and is never the
 * project's own checkout. A new head moves it in place, so a large repository is checked out
 * once; setup runs again only when what it depends on changed.
 */

/** The folder's name under `<home>/wt/<project>/`. */
export const GUARD_DIR = "guard";

/** Files whose change means dependencies must be installed again. */
const LOCKFILES = [
  "pnpm-lock.yaml",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "Cargo.lock",
  "go.sum",
  "poetry.lock",
  "uv.lock",
  "Pipfile.lock",
  "Gemfile.lock",
  "composer.lock",
];

export function guardPath(home: string, projectSlug: string): string {
  return resolve(join(home, "wt", projectSlug, GUARD_DIR));
}

/** The default branch's head: the fetched `origin/<branch>` when there is one, else the local one. */
async function branchHead(repo: string, branch: string): Promise<string> {
  if (await gitOk(repo, ["remote", "get-url", "origin"])) {
    // A failed fetch (offline) reads the head as last fetched.
    await git(repo, ["fetch", "--prune", "origin"], { timeoutMs: 120_000 }).catch(() => undefined);
    const remote = `refs/remotes/origin/${branch}`;
    if (await gitOk(repo, ["rev-parse", "--verify", "--quiet", remote])) {
      return gitText(repo, ["rev-parse", remote]);
    }
  }
  return gitText(repo, ["rev-parse", "--verify", `refs/heads/${branch}`]).catch(() => {
    throw new CommandError("not_found", `Branch ${branch} not found`);
  });
}

/**
 * What setup depends on at `head`: the setup commands and the root lockfiles' contents (their
 * blob ids). The same key as last time means setup has nothing new to do.
 */
async function setupKey(repo: string, head: string, commands: readonly string[]): Promise<string> {
  const locks = await gitText(repo, ["ls-tree", head, "--", ...LOCKFILES]).catch(() => "");
  const hash = createHash("sha256");
  return hash.update(JSON.stringify(commands)).update("\0").update(locks).digest("hex");
}

/** Where the key of the last setup that ran through is kept: in the worktree's own git folder. */
function keyFile(cwd: string): Promise<string> {
  const args = ["rev-parse", "--path-format=absolute", "--git-path", "codefactory-guard-setup"];
  return gitText(cwd, args);
}

function seen(commands: readonly string[], seenSetups: readonly string[][] | undefined): boolean {
  if (!seenSetups) return true;
  return seenSetups.some(
    (list) => list.length === commands.length && list.every((c, i) => c === commands[i]),
  );
}

/** `workspace.guard`: create the guard's worktree, or move it to the default branch's head. */
export async function prepareGuard(
  cmd: RunnerCommandOf<"workspace.guard">,
  ctx: WorkspaceContext,
  checks: Pick<CheckRunner, "runningIn">,
): Promise<RunnerCommandResult<"workspace.guard">> {
  const repo = await topLevel(cmd.repoPath).catch(() => {
    throw new CommandError("not_a_repo", `${cmd.repoPath} is not a git repository`);
  });
  const path = guardPath(ctx.home, cmd.projectSlug);
  // Never moved under a check: its result would be for neither head.
  if (checks.runningIn(path)) {
    throw new CommandError("check_running", "A check is running in the guard's worktree");
  }
  const head = await branchHead(repo, cmd.branch);
  const info = await worktreeState(repo, path);
  let created = false;
  if (info.state === "registered") {
    // In place: tracked files to the new head, and files only the old head had removed.
    // Ignored files (dependencies, build caches) stay.
    await git(path, ["checkout", "--force", "--detach", head], { timeoutMs: 10 * 60_000 });
    await git(path, ["clean", "-fd"], { timeoutMs: 10 * 60_000 });
  } else {
    if (info.state !== "missing") {
      // What an interrupted removal left there: never a worktree of someone else's.
      if (info.state === "foreign" || info.containsOther) {
        throw new CommandError("path_exists", `${path} exists and is not the guard's worktree`);
      }
      await ctx.supervisor.killUnder(path);
      await endProcessesInside(path, { home: ctx.home, removing: true });
      await discardFolder(ctx.home, path);
    }
    if (info.registered) await pruneWorktrees(repo);
    await mkdir(dirname(path), { recursive: true });
    await git(repo, ["worktree", "add", "--detach", path, head], { timeoutMs: 10 * 60_000 });
    created = true;
  }

  const { config } = await readProjectConfig(path);
  const commands = config?.setup ?? [];
  if (commands.length === 0) return { cwd: path, head, created };
  if (!seen(commands, cmd.seenSetups)) return { cwd: path, head, created, heldSetup: { commands } };
  const key = await setupKey(repo, head, commands);
  const file = await keyFile(path);
  const last = await readFile(file, "utf8").catch(() => "");
  if (!created && last.trim() === key) return { cwd: path, head, created };
  const setup = await runSetup({
    sessionId: `guard:${cmd.projectSlug}`,
    cwd: path,
    commands,
    supervisor: ctx.supervisor,
    // Nobody watches the guard's setup: its result is what counts.
    emit: () => undefined,
  });
  // Only a setup that ran through counts as done; a failed one runs again next time.
  if (setup.every((s) => s.ok)) await writeFile(file, key);
  return { cwd: path, head, created, setup };
}
