import type { ReviewVerdictInit } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { RunnerCommandError } from "../src/runner/client";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { APPROVE, factorySteps } from "./support/factory-steps";

/**
 * The reset of the work's worktree for a clean review (§10.1, One worktree per piece of work):
 * after a reviewer's environment couldn't verify the change twice, the worktree is reset in
 * place before the next reviewer starts. A reset the runner refuses, or one that fails, stops
 * the item for a person; so does an environment that still can't verify the change after it.
 * No second worktree is ever made instead.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, verifying, review } = factorySteps(() => env);

const ENVIRONMENT_ONLY: ReviewVerdictInit = {
  ...APPROVE,
  verdict: "request_changes",
  summary: "Couldn't run the tests locally: node_modules is broken",
  blockers: "environment",
};

/** A PR in verification whose reviewer's environment couldn't verify the change, twice. */
async function twoStrikes(opts: { builderRan?: boolean } = {}) {
  env = createFactoryEnv();
  await enable();
  const { id, pr, builder } = await verifying("success");
  if (opts.builderRan !== false) env.ranTurn(builder);
  const worktree = env.repo.get(builder).worktreePath as string;
  review(id, ENVIRONMENT_ONLY);
  await review(id, ENVIRONMENT_ONLY);
  expect(item(id)).toMatchObject({ stage: "failed", failureKind: "infrastructure" });
  return { id, pr, builder, worktree };
}

const reviewStarts = () => env.starts.filter((s) => s.workKey?.startsWith("factory:review:"));

describe("the reset of the work's worktree for a clean review", () => {
  it.each([
    ["the runner refuses the reset", "bad_request", /runner is from an earlier version/],
    ["the reset fails", "git_failed", /checkout failed/],
  ] as const)("stops for a person, with no fresh worktree, when %s", async (_what, code, why) => {
    const { id } = await twoStrikes();
    env.runnerAnswers["workspace.reset"] = () => {
      throw new RunnerCommandError(code, "checkout failed");
    };
    const before = env.starts.length;
    await tick();
    await tick();
    expect(item(id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(item(id).reason).toMatch(/worktree couldn't be reset for a clean review/);
    expect(item(id).reason).toMatch(why);
    expect(env.inbox.find(`inbox:factory-stuck:${id}`)).toMatchObject({
      status: "open",
      notify: "needs_you",
    });
    // No reviewer started, in that worktree or a new one.
    expect(env.starts).toHaveLength(before);
  });

  it("waits, and stops nobody, while a turn or a check runs in the worktree", async () => {
    const { id } = await twoStrikes();
    env.runnerAnswers["workspace.reset"] = () => {
      throw new RunnerCommandError("turn_running", "a turn is running in this folder");
    };
    const before = env.starts.length;
    await tick();
    await tick();
    expect(item(id).stage).toBe("verifying");
    expect(env.starts).toHaveLength(before);
    // Free again: the reset goes through and the reviewer starts.
    env.runnerAnswers["workspace.reset"] = (command) => ({
      head: (command as unknown as { ref: string }).ref,
      changed: true,
    });
    await tick();
    expect(env.starts).toHaveLength(before + 1);
    expect(item(id).reviewerSessionId).toBeTruthy();
  });

  it("stops for a person when the environment still can't verify the change after it", async () => {
    const { id, worktree } = await twoStrikes();
    await tick();
    await tick();
    // The fresh reviewer started in the reset worktree...
    expect(reviewStarts().at(-1)?.workspace).toEqual({ mode: "existing", path: worktree });
    const before = env.starts.length;
    // ...and its environment can't verify the change either, twice.
    review(id, ENVIRONMENT_ONLY);
    await review(id, ENVIRONMENT_ONLY);
    expect(item(id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(item(id).reason).toMatch(/after the work's worktree was reset for a clean review/);
    await tick();
    await tick();
    // Not reset again, and no further reviewer.
    expect(item(id).stage).toBe("failed");
    expect(env.starts).toHaveLength(before);
  });

  it("uses the worktree of a builder that was let go, while it is on disk", async () => {
    // The builder never ran a turn, so recovery lets it go as the PR's agent. Its worktree is
    // still the work's: the fresh reviewer starts there, after the reset, not in a second one.
    const { id, pr, builder, worktree } = await twoStrikes({ builderRan: false });
    const resets: unknown[] = [];
    env.runnerAnswers["workspace.reset"] = (command) => {
      resets.push(command);
      return { head: pr.headSha, changed: true };
    };
    await tick();
    await tick();
    expect(item(id).builderSessionId).toBeNull();
    expect(resets).toEqual([expect.objectContaining({ cwd: worktree, sessionId: builder })]);
    expect(reviewStarts().at(-1)?.workspace).toEqual({ mode: "existing", path: worktree });
  });
});
