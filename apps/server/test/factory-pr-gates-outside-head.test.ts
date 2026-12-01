import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectCheck } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { RunnerCommandError } from "../src/runner/client";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * A head pushed to the pull request from outside the work's worktree (a person's push, a
 * suggestion accepted on GitHub) still gets its `pr` gates (§10.1, Gates on the pull request):
 * while nobody is mid-turn in the worktree it is brought to that head, after a checkpoint, and
 * the gates run there. A reset that is refused or fails stops the item for a person.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const s = factorySteps(() => env);

const TESTS: ProjectCheck = { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" };

/** The commit the work's worktree is at, the gate runs, and the resets the runner was asked. */
let worktreeAt = "";
let ran: string[] = [];
let resets: Array<Record<string, unknown>> = [];

/** A PR in verification whose gates passed on its head, with its reviewer between turns. */
async function gatesPassed() {
  env = createFactoryEnv();
  s.enable();
  ran = [];
  resets = [];
  mkdirSync(join(env.project.path, ".codefactory"), { recursive: true });
  writeFileSync(
    join(env.project.path, ".codefactory", "project.json"),
    JSON.stringify({ checks: [TESTS] }),
  );
  worktreeAt = "head100";
  env.runnerAnswers["git.branches"] = () => ({
    current: "work",
    defaultBranch: "main",
    branches: [{ name: "work", remote: false, commit: worktreeAt, upstream: null }],
  });
  env.runnerAnswers["check.run"] = () => {
    ran.push(worktreeAt);
    return {
      exitCode: 0,
      timedOut: false,
      cancelled: false,
      durationMs: 900,
      output: "ok",
      truncated: false,
    };
  };
  // The runner fetches and moves the worktree to the commit asked for.
  env.runnerAnswers["workspace.reset"] = (command) => {
    const c = command as unknown as Record<string, unknown>;
    resets.push(c);
    worktreeAt = String(c.ref);
    return {
      head: worktreeAt,
      changed: true,
      checkpoint: { index: 2, ref: `refs/codefactory/checkpoints/${c.sessionId}/2`, commit: "c2" },
    };
  };
  const made = await s.verifying();
  expect(made.pr.headSha).toBe("head100");
  await pass();
  expect(ran).toEqual(["head100"]);
  await env.setStatus(s.item(made.id).reviewerSessionId as string, "idle");
  return made;
}

/** A verification pass, the gate run it started, and the pass that reads what it did. */
async function pass() {
  await s.tick();
  await env.factory.ctx.gateRuns.idle();
  await s.tick();
  await env.factory.ctx.gateRuns.idle();
}
const gatesCheck = (id: string) => s.item(id).checks.find((c) => c.name === "gates");

describe("a head pushed from outside the work's worktree", () => {
  it("gets its gates: the worktree is brought to it while the agent is idle", async () => {
    const { id, pr, builder } = await gatesPassed();
    const worktree = env.repo.get(builder).worktreePath as string;
    // A person pushes to the pull request's branch: the worktree doesn't have that commit.
    env.gh.push(pr, "pushed-outside", ["src/extra.ts"]);
    await pass();
    await pass();
    // Brought there once, on the PR's branch, only when needed, with a fetch.
    expect(resets).toEqual([
      expect.objectContaining({
        cwd: worktree,
        sessionId: builder,
        ref: "pushed-outside",
        branch: pr.headBranch,
        fetch: true,
        whenNeeded: true,
      }),
    ]);
    // The gates ran on that head, in that worktree, and their result is the head's.
    expect(ran).toEqual(["head100", "pushed-outside"]);
    expect(s.item(id).gates.filter((g) => g.head === "pushed-outside")).toMatchObject([
      { command: "pnpm test", status: "passed" },
    ]);
    expect(gatesCheck(id)).toMatchObject({ state: "pass" });
    expect(s.item(id).stage).toBe("verifying");
    // Nothing more on later passes.
    await pass();
    expect(resets).toHaveLength(1);
    expect(ran).toHaveLength(2);
  });

  it("waits while someone is mid-turn in the worktree", async () => {
    const { id, pr } = await gatesPassed();
    const reviewer = s.item(id).reviewerSessionId as string;
    await env.setStatus(reviewer, "running");
    env.gh.push(pr, "pushed-outside", ["src/extra.ts"]);
    await pass();
    await pass();
    expect(resets).toEqual([]);
    expect(ran).toEqual(["head100"]);
    expect(gatesCheck(id)).toMatchObject({ state: "pending" });
    // Its turn ends: the worktree is brought to the head and the gates run.
    await env.setStatus(reviewer, "idle");
    await pass();
    await pass();
    expect(resets).toHaveLength(1);
    expect(ran).toEqual(["head100", "pushed-outside"]);
  });

  it.each([
    ["the runner refuses the reset", "bad_request", /runner is from an earlier version/],
    ["the reset fails", "git_failed", /fetch failed/],
  ] as const)("stops for a person, and runs no gate, when %s", async (_what, code, why) => {
    const { id, pr } = await gatesPassed();
    env.runnerAnswers["workspace.reset"] = () => {
      throw new RunnerCommandError(code, "fetch failed");
    };
    env.gh.push(pr, "pushed-outside", ["src/extra.ts"]);
    await pass();
    await pass();
    expect(s.item(id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(s.item(id).reason).toMatch(/worktree couldn't be reset for its pull request gates/);
    expect(s.item(id).reason).toMatch(why);
    expect(env.inbox.find(`inbox:factory-stuck:${id}`)).toMatchObject({ status: "open" });
    expect(ran).toEqual(["head100"]);
    expect(env.gh.merges).toEqual([]);
  });
});
