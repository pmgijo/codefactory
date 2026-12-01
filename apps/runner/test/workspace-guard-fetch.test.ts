import { afterEach, describe, expect, it } from "vitest";
import { ProcessSupervisor } from "../src/process/supervisor";
import { prepareGuard } from "../src/workspace/guard";
import { makeRepo, removeDir, sh, tempDir, write } from "./helpers";

/**
 * One fetch per read of the default branch (§10.1): a read that prepares the guard's worktree
 * once per gate asks for the fetch on the first, and `fetch: false` on the others, which read
 * the head the first fetch left. On a repository of several gigabytes the fetch is the cost.
 */

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0).reverse()) removeDir(dir);
});

function project() {
  const upstream = makeRepo({ "README.md": "# demo\n" });
  const clone = tempDir("codefactory-clone-");
  const home = tempDir("codefactory-home-");
  dirs.push(upstream, clone, home);
  sh(clone, "clone", "-q", upstream, ".");
  const ctx = { home, supervisor: new ProcessSupervisor(), emit: () => undefined };
  const checks = { runningIn: () => false };
  const guard = (fetch?: boolean) =>
    prepareGuard(
      {
        name: "workspace.guard",
        repoPath: clone,
        projectSlug: "app",
        branch: "main",
        ...(fetch === undefined ? {} : { fetch }),
      },
      ctx,
      checks,
    );
  const commit = (message: string) => {
    write(upstream, `${message}.txt`, `${message}\n`);
    sh(upstream, "add", "-A");
    sh(upstream, "commit", "-q", "-m", message);
    return sh(upstream, "rev-parse", "HEAD");
  };
  return { upstream, clone, guard, commit };
}

describe("the guard's fetch", () => {
  it("fetches by default, and reads the head as last fetched when told not to", async () => {
    const p = project();
    const first = await p.guard();
    // Upstream moves on; the clone hasn't heard of it.
    const upstreamHead = p.commit("Add a");
    // Told not to fetch: the head is the one the last fetch left.
    expect((await p.guard(false)).head).toBe(first.head);
    expect(sh(p.clone, "rev-parse", "refs/remotes/origin/main")).toBe(first.head);
    // The default fetches, and reads the new head.
    expect((await p.guard()).head).toBe(upstreamHead);
    expect((await p.guard(true)).head).toBe(upstreamHead);
  });

  it("a later gate of the same read finds the head the first fetch left, never fetching again", async () => {
    const p = project();
    await p.guard();
    const moved = p.commit("Add b");
    // The first prepare of a read fetches; a second one in the same read doesn't, so even if
    // upstream moved again between them, both gates run at the one head.
    const firstOfRead = await p.guard();
    p.commit("Add c");
    const secondOfRead = await p.guard(false);
    expect(firstOfRead.head).toBe(moved);
    expect(secondOfRead.head).toBe(moved);
  });
});
