import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { RunnerCommandOf, RunnerCommandResult } from "@codefactory/contracts";
import { CommandError } from "../errors";
import { topLevel } from "../git/checkpoints";
import { git, gitOk, gitText, splitNul } from "../git/exec";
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
 * once; setup runs again only when its commands changed, or a lockfile changed anywhere in the
 * tree since the head setup last ran through at.
 */

/** The folder's name under `<home>/wt/<project>/`. */
export const GUARD_DIR = "guard";

/** File names whose change, anywhere in the tree, means dependencies must be installed again. */
const LOCKFILES = new Set([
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
]);

export function guardPath(home: string, projectSlug: string): string {
  return resolve(join(home, "wt", projectSlug, GUARD_DIR));
}

/** The default branch's head: the fetched `origin/<branch>` when there is one, else the local one. */
async function branchHead(repo: string, branch: string, fetch: boolean): Promise<string> {
  if (await gitOk(repo, ["remote", "get-url", "origin"])) {
    // A failed fetch (offline) reads the head as last fetched. `fetch: false` reads it as the
    // last fetch left it: a later gate of the same read, whose first one just fetched.
    if (fetch) {
      await git(repo, ["fetch", "--prune", "origin"], { timeoutMs: 120_000 }).catch(
        () => undefined,
      );
    }
    const remote = `refs/remotes/origin/${branch}`;
    if (await gitOk(repo, ["rev-parse", "--verify", "--quiet", remote])) {
      return gitText(repo, ["rev-parse", remote]);
    }
  }
  return gitText(repo, ["rev-parse", "--verify", `refs/heads/${branch}`]).catch(() => {
    throw new CommandError("not_found", `Branch ${branch} not found`);
  });
}

/** The last setup that ran through in the worktree: the head it ran at, and which commands. */
interface SetupRecord {
  head: string;
  /** A fingerprint of the setup commands. */
  commands: string;
}

function commandsKey(commands: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify(commands)).digest("hex");
}

/** Where the record is kept: in the worktree's own git folder, never among its files. */
function recordFile(cwd: string): Promise<string> {
  const args = ["rev-parse", "--path-format=absolute", "--git-path", "codefactory-guard-setup"];
  return gitText(cwd, args);
}

async function readRecord(file: string): Promise<SetupRecord | null> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as Partial<SetupRecord>;
    return typeof parsed.head === "string" && typeof parsed.commands === "string"
      ? { head: parsed.head, commands: parsed.commands }
      : null;
  } catch {
    return null;
  }
}

/**
 * Whether a lockfile differs between two commits, at any depth of the tree (a monorepo keeps
 * them in its packages). When git can't say (the older commit is gone), it counts as changed.
 */
export async function lockfileChanged(repo: string, from: string, to: string): Promise<boolean> {
  if (from === to) return false;
  try {
    // Both sides of a rename are listed, so a lockfile that moved counts too.
    const args = ["diff", "--name-only", "--no-renames", "-z", from, to];
    const { stdout } = await git(repo, args, { timeoutMs: 120_000 });
    return splitNul(stdout).some((path) => LOCKFILES.has(basename(path)));
  } catch {
    return true;
  }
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
  const head = await branchHead(repo, cmd.branch, cmd.fetch !== false);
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
  // Setup is due in a new worktree, when its commands changed, and when a lockfile changed
  // anywhere in the tree since the head it last ran through at.
  const file = await recordFile(path);
  const last = created ? null : await readRecord(file);
  const key = commandsKey(commands);
  const due = !last || last.commands !== key || (await lockfileChanged(repo, last.head, head));
  if (!due) return { cwd: path, head, created };
  const setup = await runSetup({
    sessionId: `guard:${cmd.projectSlug}`,
    cwd: path,
    commands,
    supervisor: ctx.supervisor,
    // Nobody watches the guard's setup: its result is what counts.
    emit: () => undefined,
  });
  // Only a setup that ran through counts as done; a failed one runs again next time.
  if (setup.every((s) => s.ok)) {
    const record: SetupRecord = { head, commands: key };
    await writeFile(file, JSON.stringify(record));
  }
  return { cwd: path, head, created, setup };
}
