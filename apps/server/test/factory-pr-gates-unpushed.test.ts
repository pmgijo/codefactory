import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectCheck } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * Bringing the work's worktree to a head pushed from outside it, for its `pr` gates, loses no
 * commit (§10.1, One worktree per piece of work). A worktree ahead of that head (commits never
 * pushed) is not reset: its agent is asked to push and the gates wait. A diverged one is reset
 * after its commit is kept under a ref, which the item records.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const s = factorySteps(() => env);

const TESTS: ProjectCheck = { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" };
const CP = { index: 2, ref: "refs/codefactory/checkpoints/builder/2", commit: "c2c2c2c2c2c2c2c2" };
const AHEAD = { head: "local-2", changed: false, relation: "ahead", ahead: 2 };

type Reset = { ref: string; sessionId: string; keepCommitsAs?: string };

/** The commit the work's worktree is at, the heads the gates ran on, and the resets asked. */
let worktreeAt = "";
let ran: string[] = [];
let resets: Reset[] = [];

/**
 * A PR in verification whose gates passed on its head, with its reviewer between turns, and
 * then a head pushed from outside the worktree. `answer` is what the runner says to a reset;
 * the worktree moves only when it says it changed something.
 */
async function pushedOutside(answer: (reset: Reset) => Record<string, unknown>) {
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
  env.runnerAnswers["workspace.reset"] = (command) => {
    const reset = command as unknown as Reset;
    resets.push(reset);
    const said = answer(reset);
    if (said.changed) worktreeAt = String(said.head);
    return said;
  };
  const made = await s.verifying();
  await pass();
  expect(ran).toEqual(["head100"]);
  await env.setStatus(s.item(made.id).reviewerSessionId as string, "idle");
  env.gh.push(made.pr, "pushed-outside", ["src/extra.ts"]);
  return made;
}

/** A verification pass, the gate run it started, and the pass that reads what it did. */
async function pass() {
  await s.tick();
  await env.factory.ctx.gateRuns.idle();
  await s.tick();
  await env.factory.ctx.gateRuns.idle();
}
const pushAsks = (builder: string) =>
  env.messages
    .filter((m) => m.sessionId === builder && m.text.includes("Push your commits"))
    .map((m) => m.text);
const gatesOn = (id: string, head: string) => s.item(id).gates.filter((g) => g.head === head);

describe("a head pushed from outside a worktree that has commits never pushed", () => {
  it("is not brought there: the work's agent is asked to push, once, and the gates wait", async () => {
    const { id, builder } = await pushedOutside(() => AHEAD);
    await pass();
    await pass();
    // The reset was asked to lose no commit, and it touched nothing.
    expect(resets).toHaveLength(1);
    expect(resets[0]).toMatchObject({ ref: "pushed-outside", keepCommitsAs: id });
    expect(worktreeAt).toBe("head100");
    const asks = pushAsks(builder);
    expect(asks).toHaveLength(1);
    expect(asks[0]).toContain("has 2 commits that are not on your pull request");
    expect(asks[0]).toContain("the pull request gates, which run on the pull request's head");
    // No gate ran on a tree that isn't the head's, and nothing was moved aside.
    expect(ran).toEqual(["head100"]);
    expect(gatesOn(id, "pushed-outside")).toEqual([]);
    expect(s.item(id).setAside).toBeNull();
    expect(s.item(id).stage).toBe("verifying");
    expect(s.item(id).note).toMatch(/asked to push them before its pull request gates/);
    // While it works on that, the runner isn't asked again and it isn't asked twice.
    await pass();
    expect(resets).toHaveLength(1);
    expect(pushAsks(builder)).toHaveLength(1);
    expect(env.gh.merges).toEqual([]);
  });

  it("stops for a person when the agent was asked and the commits are still there", async () => {
    const { id, builder } = await pushedOutside(() => AHEAD);
    await pass();
    await pass();
    expect(pushAsks(builder)).toHaveLength(1);
    // Its turn ends without a push (the head is the same), and the grace period passes.
    await env.setStatus(builder, "idle");
    const grace = env.factory.data.loopOrNew(env.project.id).tuning.idleGraceMin;
    env.clock.offsetMs += (grace + 1) * 60_000;
    await pass();
    expect(s.item(id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(s.item(id).reason).toMatch(
      /has 2 commits that were never pushed, so it wasn't reset for its pull request gates/,
    );
    expect(s.item(id).reason).toMatch(/asked to push them and didn't/);
    expect(env.inbox.find(`inbox:factory-stuck:${id}`)).toMatchObject({ status: "open" });
    // Still nothing was reset and no gate ran on another tree.
    expect(pushAsks(builder)).toHaveLength(1);
    expect(worktreeAt).toBe("head100");
    expect(ran).toEqual(["head100"]);
    expect(s.item(id).setAside).toBeNull();
    expect(env.gh.merges).toEqual([]);
  });

  it("runs the gates on the head the agent's push makes", async () => {
    const { id, pr, builder } = await pushedOutside(() => AHEAD);
    await pass();
    await pass();
    expect(pushAsks(builder)).toHaveLength(1);
    // The agent rebases and pushes: the pull request's head is now the worktree's commit.
    worktreeAt = "local-2";
    env.gh.push(pr, "local-2", ["src/extra.ts", "src/more.ts"]);
    await env.setStatus(builder, "idle");
    await pass();
    await pass();
    expect(ran).toEqual(["head100", "local-2"]);
    expect(gatesOn(id, "local-2")).toMatchObject([{ command: "pnpm test", status: "passed" }]);
    expect(pushAsks(builder)).toHaveLength(1);
    expect(s.item(id).setAside).toBeNull();
    expect(s.item(id).failureKind).not.toBe("stuck");
  });
});

describe("a head pushed from outside a worktree that has diverged from it", () => {
  it("is brought there after its commit is kept under a ref, and the gates run", async () => {
    const kept = (id: string) => ({
      ref: `refs/codefactory/set-aside/${id}/1`,
      commit: "10ca1c0ffee00000",
    });
    const { id, builder } = await pushedOutside((r) => ({
      head: r.ref,
      changed: true,
      checkpoint: CP,
      relation: "diverged",
      setAside: kept(r.keepCommitsAs as string),
    }));
    await pass();
    await pass();
    expect(resets).toHaveLength(1);
    expect(resets[0]).toMatchObject({ ref: "pushed-outside", keepCommitsAs: id });
    // The item records the checkpoint (its files) and the ref that keeps its commits.
    expect(s.item(id).setAside).toMatchObject({
      ref: CP.ref,
      head: "pushed-outside",
      for: "gates",
      commits: kept(id),
    });
    // Nobody is asked to push: the reset went ahead, and the gates are the new head's.
    expect(pushAsks(builder)).toEqual([]);
    expect(ran).toEqual(["head100", "pushed-outside"]);
    expect(gatesOn(id, "pushed-outside")).toMatchObject([
      { command: "pnpm test", status: "passed" },
    ]);
    expect(s.item(id).stage).toBe("verifying");
  });
});
