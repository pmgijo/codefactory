import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RunnerEvent } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { CommandError } from "../src/errors";
import { resetWorkspace } from "../src/workspace/reset";
import { makeRepo, removeDir, sh, tempDir, write } from "./helpers";

/**
 * `workspace.reset` (§10.1, One worktree per piece of work): a work's worktree goes back to a
 * commit in place. A checkpoint is taken first, ignored files are kept, and it never runs while
 * a turn or a check is in the folder.
 */

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0).reverse()) removeDir(dir);
});

/** A project's checkout and one CodeFactory worktree of it, on its own branch, one commit in. */
function work() {
  const repo = makeRepo({
    "README.md": "# demo\n",
    ".gitignore": "node_modules/\ndist/\n",
    "src/a.ts": "export const a = 1;\n",
  });
  const home = tempDir("codefactory-home-");
  dirs.push(repo, home);
  const base = sh(repo, "rev-parse", "HEAD");
  const cwd = join(home, "wt", "app", "a1b2c3d4");
  mkdirSync(join(home, "wt", "app"), { recursive: true });
  sh(repo, "worktree", "add", "-q", "-b", "codefactory/work", cwd, base);
  write(cwd, "src/a.ts", "export const a = 2;\n");
  sh(cwd, "add", "-A");
  sh(cwd, "commit", "-q", "-m", "The pull request's change");
  const head = sh(cwd, "rev-parse", "HEAD");
  const events: RunnerEvent[] = [];
  const busy = { turns: [] as string[], check: false };
  const reset = (ref: string, at = cwd) =>
    resetWorkspace(
      { name: "workspace.reset", cwd: at, sessionId: "s1", ref },
      { home, emit: (e) => events.push(e) },
      { turnsIn: () => busy.turns, checks: { runningIn: () => busy.check } },
    );
  return { repo, home, cwd, base, head, events, busy, reset };
}

const code = (error: unknown) => (error instanceof CommandError ? error.code : String(error));
const read = (root: string, path: string) => readFileSync(join(root, path), "utf8");

describe("resetting a work's worktree", () => {
  it("takes a checkpoint, then sets tracked files to the commit and removes untracked ones", async () => {
    const w = work();
    // A reviewer's leftovers: an edit, a staged edit, a new file, a new folder.
    write(w.cwd, "src/a.ts", "export const a = 'broken';\n");
    write(w.cwd, "README.md", "# changed\n");
    sh(w.cwd, "add", "README.md");
    write(w.cwd, "notes.txt", "scratch\n");
    write(w.cwd, "tmp/out.log", "log\n");
    // Dependencies and build output: ignored.
    write(w.cwd, "node_modules/dep/index.js", "module.exports = 1;\n");
    write(w.cwd, "dist/app.js", "built\n");

    const res = await w.reset(w.head);
    expect(res).toMatchObject({ head: w.head, changed: true });
    expect(read(w.cwd, "src/a.ts")).toBe("export const a = 2;\n");
    expect(read(w.cwd, "README.md")).toBe("# demo\n");
    expect(existsSync(join(w.cwd, "notes.txt"))).toBe(false);
    expect(existsSync(join(w.cwd, "tmp"))).toBe(false);
    expect(sh(w.cwd, "status", "--porcelain")).toBe("");
    // Ignored files are never wiped.
    expect(read(w.cwd, "node_modules/dep/index.js")).toBe("module.exports = 1;\n");
    expect(read(w.cwd, "dist/app.js")).toBe("built\n");
    // Still on its branch, which is where the commit is.
    expect(sh(w.cwd, "rev-parse", "--abbrev-ref", "HEAD")).toBe("codefactory/work");

    // Nothing was lost: the checkpoint holds what was there, untracked files included.
    expect(res.checkpoint).toMatchObject({ index: 0 });
    expect(sh(w.cwd, "rev-parse", res.checkpoint.ref)).toBe(res.checkpoint.commit);
    const kept = (path: string) => sh(w.cwd, "show", `${res.checkpoint.commit}:${path}`);
    expect(kept("src/a.ts")).toBe("export const a = 'broken';");
    expect(kept("README.md")).toBe("# changed");
    expect(kept("notes.txt")).toBe("scratch");
    expect(kept("tmp/out.log")).toBe("log");
    expect(w.events).toEqual([
      {
        kind: "checkpoint.created",
        sessionId: "s1",
        index: 0,
        ref: res.checkpoint.ref,
        commit: res.checkpoint.commit,
      },
    ]);
  });

  it("moves the branch to another commit, and says when there was nothing to reset", async () => {
    const w = work();
    const back = await w.reset(w.base);
    expect(back).toMatchObject({ head: w.base, changed: true });
    expect(read(w.cwd, "src/a.ts")).toBe("export const a = 1;\n");
    expect(sh(w.cwd, "rev-parse", "codefactory/work")).toBe(w.base);
    // The commit it left is kept by the checkpoint, whose parent it is.
    expect(sh(w.cwd, "rev-parse", `${back.checkpoint.commit}^`)).toBe(w.head);
    const again = await w.reset(w.base);
    expect(again).toMatchObject({ head: w.base, changed: false });
    // Each reset takes its own checkpoint.
    expect(again.checkpoint.index).toBe(1);
  });

  it("touches nothing while a turn or a check is in the folder", async () => {
    const w = work();
    write(w.cwd, "notes.txt", "mid-turn\n");
    w.busy.turns = ["s-reviewer"];
    await expect(w.reset(w.head)).rejects.toSatisfy((e) => code(e) === "turn_running");
    w.busy.turns = [];
    w.busy.check = true;
    await expect(w.reset(w.head)).rejects.toSatisfy((e) => code(e) === "check_running");
    expect(read(w.cwd, "notes.txt")).toBe("mid-turn\n");
    // Not even a checkpoint was taken.
    expect(w.events).toEqual([]);
    expect(sh(w.cwd, "for-each-ref", "refs/codefactory/checkpoints")).toBe("");
  });

  it("resets only a CodeFactory worktree, never the project's own checkout", async () => {
    const w = work();
    write(w.repo, "local.txt", "the user's own file\n");
    await expect(w.reset("HEAD", w.repo)).rejects.toSatisfy((e) => code(e) === "not_a_worktree");
    expect(read(w.repo, "local.txt")).toBe("the user's own file\n");
    // A folder inside the worktree, or one that isn't there.
    await expect(w.reset(w.head, join(w.cwd, "src"))).rejects.toSatisfy(
      (e) => code(e) === "not_a_worktree",
    );
    await expect(w.reset(w.head, join(w.home, "wt", "app", "gone"))).rejects.toBeInstanceOf(
      CommandError,
    );
  });

  it("refuses a commit it can't find, before changing anything", async () => {
    const w = work();
    write(w.cwd, "notes.txt", "kept\n");
    await expect(w.reset("origin/no-such-branch")).rejects.toSatisfy(
      (e) => code(e) === "not_found",
    );
    expect(read(w.cwd, "notes.txt")).toBe("kept\n");
    expect(w.events).toEqual([]);
  });
});
