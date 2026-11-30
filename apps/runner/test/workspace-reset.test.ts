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
  const reset = (
    ref: string,
    at = cwd,
    opts: { branch?: string; whenNeeded?: boolean; keepCommitsAs?: string } = {},
  ) =>
    resetWorkspace(
      { name: "workspace.reset", cwd: at, sessionId: "s1", ref, ...opts },
      { home, emit: (e) => events.push(e) },
      { turnsIn: () => busy.turns, checks: { runningIn: () => busy.check } },
    );
  return { repo, home, cwd, base, head, events, busy, reset };
}

/** The checkpoint a reset took: every reset that changes anything takes one. */
function taken<T>(res: { checkpoint?: T }): T {
  if (!res.checkpoint) throw new Error("the reset took no checkpoint");
  return res.checkpoint;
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
    const cp = taken(res);
    expect(cp).toMatchObject({ index: 0 });
    expect(sh(w.cwd, "rev-parse", cp.ref)).toBe(cp.commit);
    const kept = (path: string) => sh(w.cwd, "show", `${cp.commit}:${path}`);
    expect(kept("src/a.ts")).toBe("export const a = 'broken';");
    expect(kept("README.md")).toBe("# changed");
    expect(kept("notes.txt")).toBe("scratch");
    expect(kept("tmp/out.log")).toBe("log");
    expect(w.events).toEqual([
      {
        kind: "checkpoint.created",
        sessionId: "s1",
        index: 0,
        ref: cp.ref,
        commit: cp.commit,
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
    expect(sh(w.cwd, "rev-parse", `${taken(back).commit}^`)).toBe(w.head);
    const again = await w.reset(w.base);
    expect(again).toMatchObject({ head: w.base, changed: false });
    // Each reset takes its own checkpoint.
    expect(taken(again).index).toBe(1);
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

  it("does nothing, and takes no checkpoint, when asked only if needed and nothing is", async () => {
    const w = work();
    const opts = { branch: "codefactory/work", whenNeeded: true };
    const clean = await w.reset(w.head, w.cwd, opts);
    expect(clean).toEqual({ head: w.head, changed: false });
    expect(w.events).toEqual([]);
    expect(sh(w.cwd, "for-each-ref", "refs/codefactory/checkpoints")).toBe("");
    // Ignored files alone are nothing to reset.
    write(w.cwd, "node_modules/dep/index.js", "module.exports = 1;\n");
    expect((await w.reset(w.head, w.cwd, opts)).changed).toBe(false);
    // An uncommitted change is: it is checkpointed, then gone.
    write(w.cwd, "notes.txt", "left behind\n");
    const dirty = await w.reset(w.head, w.cwd, opts);
    expect(dirty).toMatchObject({ head: w.head, changed: true });
    expect(sh(w.cwd, "show", `${taken(dirty).commit}:notes.txt`)).toBe("left behind");
    expect(existsSync(join(w.cwd, "notes.txt"))).toBe(false);
    // So is a worktree behind the commit asked for.
    sh(w.cwd, "reset", "-q", "--hard", w.base);
    const behind = await w.reset(w.head, w.cwd, opts);
    expect(behind).toMatchObject({ head: w.head, changed: true });
    expect(read(w.cwd, "src/a.ts")).toBe("export const a = 2;\n");
  });

  it("puts the worktree on the branch asked for, at the commit", async () => {
    const w = work();
    // As a reviewer's worktree is left: on a branch of its own, with a stray file.
    sh(w.cwd, "checkout", "-q", "-b", "codefactory/review-7");
    write(w.cwd, "notes.txt", "review notes\n");
    const res = await w.reset(w.head, w.cwd, { branch: "codefactory/work", whenNeeded: true });
    expect(res).toMatchObject({ head: w.head, changed: true });
    expect(sh(w.cwd, "rev-parse", "--abbrev-ref", "HEAD")).toBe("codefactory/work");
    expect(sh(w.cwd, "status", "--porcelain")).toBe("");
    expect(sh(w.cwd, "show", `${taken(res).commit}:notes.txt`)).toBe("review notes");
    // A branch the project's own checkout has checked out is refused by git.
    const main = sh(w.repo, "rev-parse", "--abbrev-ref", "HEAD");
    await expect(w.reset(w.head, w.cwd, { branch: main })).rejects.toThrow();
    expect(sh(w.cwd, "rev-parse", "--abbrev-ref", "HEAD")).toBe("codefactory/work");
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

describe("a reset that may lose no commit", () => {
  const KEEP = { whenNeeded: true, keepCommitsAs: "item-1" };
  /** One more commit in `cwd`; its sha. */
  function commit(cwd: string, path: string, content: string, message: string): string {
    write(cwd, path, content);
    sh(cwd, "add", "-A");
    sh(cwd, "commit", "-q", "-m", message);
    return sh(cwd, "rev-parse", "HEAD");
  }
  /** A commit on top of `parent` that the worktree's branch doesn't have, made in the repo. */
  function elsewhere(w: ReturnType<typeof work>, parent: string, file = "src/pushed.ts"): string {
    sh(w.repo, "checkout", "-q", "--detach", parent);
    const sha = commit(w.repo, file, "export const pushed = 1;\n", "Pushed elsewhere");
    sh(w.repo, "checkout", "-q", "main");
    return sha;
  }
  const refs = (cwd: string) =>
    sh(cwd, "for-each-ref", "--format=%(refname)", "refs/codefactory/set-aside");

  it("fast-forwards a worktree that is behind the commit, keeping no ref", async () => {
    const w = work();
    const pushed = elsewhere(w, w.head);
    const res = await w.reset(pushed, w.cwd, KEEP);
    expect(res).toMatchObject({ head: pushed, changed: true, relation: "behind" });
    expect(res.setAside).toBeUndefined();
    expect(sh(w.cwd, "rev-parse", "HEAD")).toBe(pushed);
    expect(read(w.cwd, "src/pushed.ts")).toBe("export const pushed = 1;\n");
    expect(refs(w.cwd)).toBe("");
    // At the commit already, and clean: nothing to do.
    const again = await w.reset(pushed, w.cwd, KEEP);
    expect(again).toEqual({ head: pushed, changed: false, relation: "same" });
  });

  it("touches nothing when the worktree is ahead: its unpushed commits stay", async () => {
    const w = work();
    const first = commit(w.cwd, "src/b.ts", "export const b = 1;\n", "Not pushed, one");
    const local = commit(w.cwd, "src/c.ts", "export const c = 1;\n", "Not pushed, two");
    // Uncommitted work beside them stays too: no reset means no checkpoint is needed.
    write(w.cwd, "notes.txt", "in progress\n");
    const res = await w.reset(w.head, w.cwd, KEEP);
    expect(res).toEqual({ head: local, changed: false, relation: "ahead", ahead: 2 });
    expect(sh(w.cwd, "rev-parse", "HEAD")).toBe(local);
    expect(sh(w.cwd, "rev-parse", "HEAD^")).toBe(first);
    expect(read(w.cwd, "notes.txt")).toBe("in progress\n");
    expect(read(w.cwd, "src/c.ts")).toBe("export const c = 1;\n");
    expect(w.events).toEqual([]);
    expect(refs(w.cwd)).toBe("");
    // Also without `whenNeeded`: ahead is never reset when no commit may be lost.
    const forced = await w.reset(w.head, w.cwd, { keepCommitsAs: "item-1" });
    expect(forced).toMatchObject({ changed: false, relation: "ahead", ahead: 2 });
    expect(sh(w.cwd, "rev-parse", "HEAD")).toBe(local);
  });

  it("keeps a diverged worktree's commit under a ref before it resets", async () => {
    const w = work();
    const local = commit(w.cwd, "src/b.ts", "export const b = 1;\n", "Not pushed");
    const pushed = elsewhere(w, w.head);
    write(w.cwd, "notes.txt", "in progress\n");
    const res = await w.reset(pushed, w.cwd, KEEP);
    const ref = "refs/codefactory/set-aside/item-1/1";
    expect(res).toMatchObject({
      head: pushed,
      changed: true,
      relation: "diverged",
      setAside: { ref, commit: local },
    });
    // The worktree is at the commit asked for, without the local commit's file.
    expect(sh(w.cwd, "rev-parse", "HEAD")).toBe(pushed);
    expect(existsSync(join(w.cwd, "src/b.ts"))).toBe(false);
    // The commit itself is kept, with its history, under a ref git won't prune.
    expect(sh(w.cwd, "rev-parse", ref)).toBe(local);
    expect(sh(w.cwd, "log", "-1", "--format=%s", ref)).toBe("Not pushed");
    expect(sh(w.cwd, "rev-parse", `${ref}^`)).toBe(w.head);
    expect(sh(w.cwd, "show", `${ref}:src/b.ts`)).toBe("export const b = 1;");
    // The uncommitted file went to the checkpoint, as always.
    expect(sh(w.cwd, "show", `${taken(res).commit}:notes.txt`)).toBe("in progress");

    // A second divergence gets the next number; the first ref is left as it is.
    const local2 = commit(w.cwd, "src/d.ts", "export const d = 1;\n", "Not pushed either");
    const pushed2 = elsewhere(w, pushed, "src/pushed-again.ts");
    const res2 = await w.reset(pushed2, w.cwd, KEEP);
    expect(res2.setAside).toEqual({ ref: "refs/codefactory/set-aside/item-1/2", commit: local2 });
    expect(sh(w.cwd, "rev-parse", ref)).toBe(local);
    expect(refs(w.cwd).split("\n")).toHaveLength(2);
  });

  it("looks at nothing when not asked: the worktree goes to the commit, as before", async () => {
    const w = work();
    const local = commit(w.cwd, "src/b.ts", "export const b = 1;\n", "Not pushed");
    const res = await w.reset(w.head);
    expect(res).toMatchObject({ head: w.head, changed: true });
    expect(res.relation).toBeUndefined();
    expect(res.setAside).toBeUndefined();
    expect(sh(w.cwd, "rev-parse", "HEAD")).toBe(w.head);
    expect(refs(w.cwd)).toBe("");
    // Only the checkpoint holds it, as its parent.
    expect(sh(w.cwd, "rev-parse", `${taken(res).commit}^`)).toBe(local);
  });
});
