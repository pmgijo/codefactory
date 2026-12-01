import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ProcessSupervisor } from "../src/process/supervisor";
import { guardPath, prepareGuard } from "../src/workspace/guard";
import { makeRepo, removeDir, sh, tempDir, write } from "./helpers";

/**
 * The default-branch guard's worktree (§10.1): one per project at the default branch's head,
 * moved in place to each new head, with setup run again only when it has something new to do.
 */

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0).reverse()) removeDir(dir);
});

/** Appends a line to `setup.log` in the worktree each time setup runs. */
const SETUP = `node -e "require('fs').appendFileSync('setup.log', 'ran\\n')"`;
const config = (setup: string[]) => JSON.stringify({ setup });

function project(files: Record<string, string> = {}) {
  const upstream = makeRepo({
    "README.md": "# demo\n",
    ".gitignore": "setup.log\nnode_modules/\n",
    ".codefactory/project.json": config([SETUP]),
    "pnpm-lock.yaml": "lock: 1\n",
    ...files,
  });
  const clone = tempDir("codefactory-clone-");
  const home = tempDir("codefactory-home-");
  dirs.push(upstream, clone, home);
  sh(clone, "clone", "-q", upstream, ".");
  const ctx = { home, supervisor: new ProcessSupervisor(), emit: () => undefined };
  const running = { in: null as string | null };
  const checks = { runningIn: (cwd: string) => running.in === cwd };
  const guard = (seenSetups?: string[][]) =>
    prepareGuard(
      {
        name: "workspace.guard",
        repoPath: clone,
        projectSlug: "app",
        branch: "main",
        ...(seenSetups ? { seenSetups } : {}),
      },
      ctx,
      checks,
    );
  const commit = (path: string, content: string, message: string) => {
    write(upstream, path, content);
    sh(upstream, "add", "-A");
    sh(upstream, "commit", "-q", "-m", message);
    return sh(upstream, "rev-parse", "HEAD");
  };
  const setupRuns = (cwd: string) =>
    existsSync(join(cwd, "setup.log"))
      ? readFileSync(join(cwd, "setup.log"), "utf8").trim().split("\n").length
      : 0;
  return { upstream, clone, home, guard, commit, running, setupRuns };
}

describe("the default-branch guard's worktree", () => {
  it("is created once at the default branch's head, outside the project's checkout", async () => {
    const p = project();
    const first = await p.guard();
    expect(first.cwd).toBe(guardPath(p.home, "app"));
    expect(first.created).toBe(true);
    expect(first.head).toBe(sh(p.upstream, "rev-parse", "HEAD"));
    expect(sh(first.cwd, "rev-parse", "HEAD")).toBe(first.head);
    // Detached: it holds no branch, so it leaves none behind.
    expect(sh(first.cwd, "rev-parse", "--abbrev-ref", "HEAD")).toBe("HEAD");
    expect(first.setup?.map((s) => s.ok)).toEqual([true]);
    expect(p.setupRuns(first.cwd)).toBe(1);
    // The user's own checkout is untouched.
    expect(existsSync(join(p.clone, "setup.log"))).toBe(false);
  });

  it("moves in place to a new head, keeping ignored files and running no setup", async () => {
    const p = project();
    const first = await p.guard();
    write(first.cwd, "node_modules/dep/index.js", "module.exports = 1;\n");
    const head = p.commit("src/a.ts", "export const a = 1;\n", "Add a");
    const moved = await p.guard();
    expect(moved).toMatchObject({ cwd: first.cwd, head, created: false });
    expect(moved.setup).toBeUndefined();
    expect(existsSync(join(moved.cwd, "src/a.ts"))).toBe(true);
    // Dependencies and build caches are never wiped.
    expect(existsSync(join(moved.cwd, "node_modules/dep/index.js"))).toBe(true);
    expect(p.setupRuns(moved.cwd)).toBe(1);
    // The same head again: nothing to do.
    expect((await p.guard()).setup).toBeUndefined();
  });

  it("runs setup again when the lockfile or the setup commands changed", async () => {
    const p = project();
    const first = await p.guard();
    p.commit("pnpm-lock.yaml", "lock: 2\n", "Bump a dependency");
    expect((await p.guard()).setup?.map((s) => s.ok)).toEqual([true]);
    expect(p.setupRuns(first.cwd)).toBe(2);
    const second = `${SETUP} && node -e "process.exit(0)"`;
    p.commit(".codefactory/project.json", config([second]), "Change setup");
    expect((await p.guard()).setup?.map((s) => s.command)).toEqual([second]);
    expect(p.setupRuns(first.cwd)).toBe(3);
  });

  it("runs setup again when a lockfile changes anywhere in the tree", async () => {
    const p = project();
    const first = await p.guard();
    expect(p.setupRuns(first.cwd)).toBe(1);
    // A package of a monorepo gets its own lockfile: dependencies changed.
    p.commit("packages/web/pnpm-lock.yaml", "lock: 1\n", "Add the web package");
    expect((await p.guard()).setup?.map((s) => s.ok)).toEqual([true]);
    expect(p.setupRuns(first.cwd)).toBe(2);
    // Other files beside it, or files merely named like one, change nothing for setup.
    p.commit("packages/web/src/index.ts", "export {};\n", "Add code");
    p.commit("docs/pnpm-lock.yaml.md", "notes\n", "Add notes");
    expect((await p.guard()).setup).toBeUndefined();
    // Several heads later, one of them having touched a nested lockfile: seen from the head
    // setup last finished at, however many commits ago.
    p.commit("services/api/Cargo.lock", "# lock\n", "Add the api service");
    p.commit("README.md", "# demo 2\n", "Docs");
    expect((await p.guard()).setup?.map((s) => s.ok)).toEqual([true]);
    expect(p.setupRuns(first.cwd)).toBe(3);
    expect((await p.guard()).setup).toBeUndefined();
  });

  it("holds setup no person has seen, and runs a failed setup again next time", async () => {
    const p = project();
    const held = await p.guard([["pnpm install"]]);
    expect(held.heldSetup).toEqual({ commands: [SETUP] });
    expect(held.setup).toBeUndefined();
    expect(p.setupRuns(held.cwd)).toBe(0);
    const failing = `node -e "process.exit(2)"`;
    p.commit(".codefactory/project.json", config([failing]), "Break setup");
    expect((await p.guard()).setup).toMatchObject([{ ok: false, exitCode: 2 }]);
    // Not recorded as done: the same head tries again.
    expect((await p.guard()).setup).toMatchObject([{ ok: false }]);
  });

  it("is never moved while a check runs in it", async () => {
    const p = project();
    const first = await p.guard();
    p.commit("src/a.ts", "export const a = 1;\n", "Add a");
    p.running.in = first.cwd;
    await expect(p.guard()).rejects.toMatchObject({ code: "check_running" });
    expect(sh(first.cwd, "rev-parse", "HEAD")).toBe(first.head);
    p.running.in = null;
    expect((await p.guard()).head).not.toBe(first.head);
  });
});
