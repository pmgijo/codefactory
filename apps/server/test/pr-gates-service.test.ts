import type { ProjectCheck } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { createPrGatesEnv, type PrGatesEnv } from "./support/pr-gates-env";

/**
 * Gates on a session's pull request (§9): the `pr` gates run once per head in the session's
 * worktree, the worktree is never moved, and results are kept per pull request.
 */

let p: PrGatesEnv;
afterEach(async () => {
  await p?.close();
});

const TESTS: ProjectCheck = { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" };
const BUILD: ProjectCheck = { command: "pnpm build", name: "Build", stage: "pr" };
const LINT: ProjectCheck = { command: "pnpm lint", name: "Lint" };

const standing = (number: number) => p.gates.view(p.id(number)).standing;
const record = (number: number) => p.gates.view(p.id(number)).record;

describe("the pr gates of a session's pull request", () => {
  it("run once per head in the session's worktree, and only the pr gates", async () => {
    p = createPrGatesEnv([LINT, TESTS, BUILD]);
    p.session(7);
    p.worktreeAt = "head1";
    await p.push(7, "head1");
    expect(p.ran).toEqual([
      { head: "head1", command: "pnpm test" },
      { head: "head1", command: "pnpm build" },
    ]);
    expect(record(7)?.gates).toMatchObject([
      { command: "pnpm test", name: "Tests", kind: "tests", head: "head1", status: "passed" },
      { command: "pnpm build", head: "head1", status: "passed" },
    ]);
    expect(record(7)?.diffRules).toMatchObject({ head: "head1", findings: [] });
    expect(standing(7)).toMatchObject({ state: "passed", head: "head1" });
    expect(p.sent).toEqual([]);
    // The same head again runs nothing more.
    await p.push(7, "head1");
    expect(p.ran).toHaveLength(2);
    // A new head has no results: they run again, on it.
    p.worktreeAt = "head2";
    await p.push(7, "head2");
    expect(p.ran.slice(2).map((r) => r.head)).toEqual(["head2", "head2"]);
    expect(standing(7)).toMatchObject({ state: "passed", head: "head2" });
  });

  it("are off, and run nothing, while the session's Checks switch is off", async () => {
    p = createPrGatesEnv([TESTS]);
    p.session(7, { checks: { commands: [], untilPass: false, maxRounds: 3 } });
    p.worktreeAt = "head1";
    await p.push(7, "head1");
    // No gate ran and no line was read (the default review is `pr-gates-review.test.ts`'s).
    expect(p.commands).toEqual([]);
    expect(record(7)?.gates ?? []).toEqual([]);
    expect(record(7)?.diffRules ?? null).toBeNull();
    expect(standing(7)).toMatchObject({ state: "off" });
    expect(standing(7).detail).toMatch(/Checks are switched off/);
  });

  it("run nothing for a read-only session, or a pull request no session is linked to", async () => {
    p = createPrGatesEnv([TESTS]);
    p.session(7, { autonomy: "read_only" });
    p.worktreeAt = "head1";
    await p.push(7, "head1");
    await p.push(8, "head1");
    expect(p.commands).toEqual([]);
    expect(standing(7).state).toBe("off");
    expect(standing(8).state).toBe("off");
  });

  it("wait while the session is mid-turn, its checks run or a message waits for it", async () => {
    p = createPrGatesEnv([TESTS]);
    const s = p.session(7, { status: "running" });
    p.worktreeAt = "head1";
    await p.push(7, "head1");
    expect(p.ran).toEqual([]);
    expect(standing(7)).toMatchObject({ state: "waiting" });
    expect(standing(7).detail).toMatch(/turn to end/);
    p.env.repo.update(s.id, (x) => ({ ...x, status: "idle" }));
    p.busy.add(s.id);
    await p.push(7, "head1");
    expect(p.ran).toEqual([]);
    expect(standing(7).detail).toMatch(/checks and messages/);
    p.busy.clear();
    await p.push(7, "head1");
    expect(p.ran).toHaveLength(1);
    expect(standing(7).state).toBe("passed");
  });

  it("never move a worktree that isn't at the head: they wait and say its commits need a push", async () => {
    p = createPrGatesEnv([TESTS]);
    const s = p.session(7);
    // The session committed locally and hasn't pushed: its worktree is ahead of the pull request.
    p.worktreeAt = "local9";
    await p.push(7, "head1");
    expect(p.ran).toEqual([]);
    expect(record(7)?.gates).toEqual([]);
    expect(standing(7)).toMatchObject({ state: "waiting", head: "head1" });
    expect(standing(7).detail).toContain(
      "The session's worktree is at local9, not the pull request's head head1",
    );
    expect(standing(7).detail).toContain("its commits have to be pushed");
    expect(standing(7).detail).toContain("Nothing was moved");
    // The runner was only asked where the worktree is: no reset, no checkout, no check.
    expect(new Set(p.commands)).toEqual(new Set(["git.branches"]));
    // No agent is asked to do anything about it.
    expect(p.sent).toEqual([]);
    // Looked at again only once the session has changed; then the pushed head is checked.
    const asked = p.commands.length;
    await p.push(7, "head1");
    expect(p.commands).toHaveLength(asked);
    p.env.repo.update(s.id, (x) => ({ ...x, updatedAt: "2026-11-30T11:00:00.000Z" }));
    p.worktreeAt = "local9";
    await p.push(7, "local9");
    expect(p.ran).toEqual([{ head: "local9", command: "pnpm test" }]);
    expect(standing(7)).toMatchObject({ state: "passed", head: "local9" });
  });

  it("record nothing when the worktree moved while they ran", async () => {
    p = createPrGatesEnv([TESTS]);
    p.session(7);
    p.worktreeAt = "head1";
    p.exits["pnpm test"] = 1;
    // The worktree moves while the gate runs, as a commit made meanwhile would move it.
    p.duringCheck = () => {
      p.worktreeAt = "elsewhere";
    };
    await p.push(7, "head1");
    // The gate did run, at the head, and its result was thrown away.
    expect(p.ran).toEqual([{ head: "head1", command: "pnpm test" }]);
    expect(record(7)?.gates ?? []).toEqual([]);
    expect(standing(7).state).not.toBe("failed");
    expect(p.sent).toEqual([]);
  });

  it("leave out a gate that fails on the default branch too", async () => {
    p = createPrGatesEnv([TESTS, BUILD]);
    p.session(7);
    p.worktreeAt = "head1";
    p.exits["pnpm test"] = 1;
    p.onBase = ["pnpm test"];
    await p.push(7, "head1");
    expect(record(7)?.gates).toMatchObject([
      { command: "pnpm test", status: "failed", onBase: true },
      { command: "pnpm build", status: "passed" },
    ]);
    expect(standing(7).state).toBe("passed");
    expect(standing(7).detail).toContain("Tests fails on the default branch too");
    expect(p.sent).toEqual([]);
  });

  it("are shared by a session that takes the pull request over", async () => {
    p = createPrGatesEnv([TESTS]);
    const first = p.session(7, { createdAt: "2026-11-30T09:00:00.000Z" });
    p.worktreeAt = "head1";
    p.exits["pnpm test"] = 1;
    await p.push(7, "head1");
    expect(p.sent.map((m) => m.sessionId)).toEqual([first.id]);
    // A handoff: a newer session linked to the same pull request, the first one archived.
    p.env.repo.update(first.id, (x) => ({ ...x, archivedAt: "2026-11-30T10:30:00.000Z" }));
    const second = p.session(7, { createdAt: "2026-11-30T10:30:00.000Z" });
    expect(record(7)?.gates).toMatchObject([{ head: "head1", status: "failed" }]);
    expect(standing(7).state).toBe("failed");
    // Its push is checked in its worktree, and what fails goes to it; one record throughout.
    p.worktreeAt = "head2";
    await p.push(7, "head2");
    expect(p.sent.map((m) => m.sessionId)).toEqual([first.id, second.id]);
    expect(record(7)).toMatchObject({ id: p.id(7), revises: 2 });
  });
});
