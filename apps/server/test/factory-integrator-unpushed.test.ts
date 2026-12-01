import { afterEach, describe, expect, it } from "vitest";
import type { FactoryPr } from "../src/services/factory/github-port";
import { takeOverWorktree } from "../src/services/factory/work-worktree";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";
import type { FakePr } from "./support/fake-factory-github";

/**
 * An integrator taking over the work's worktree loses no commit (§10.1, One worktree per piece
 * of work). A worktree ahead of the pull request's head (commits never pushed) is not reset:
 * with no agent left to push them the item stops for a person at once, and an agent that is
 * still there is asked to push. A diverged one is reset after its commit is kept under a ref.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, verifying } = factorySteps(() => env);

const CP = { index: 3, ref: "refs/codefactory/checkpoints/builder/3", commit: "c3c3c3c3c3c3c3c3" };
const AHEAD = { head: "local-2", changed: false, relation: "ahead", ahead: 2 };

type Reset = { cwd: string; ref: string; keepCommitsAs?: string };

/**
 * A PR in verification with its reviewer between turns in the work's worktree. `answer` is what
 * the runner says to each `workspace.reset`.
 */
async function inVerification(answer: (reset: Reset) => unknown) {
  env = createFactoryEnv();
  await enable();
  const made = await verifying("pending");
  await env.setStatus(item(made.id).reviewerSessionId as string, "idle");
  const resets: Reset[] = [];
  env.runnerAnswers["workspace.reset"] = (command) => {
    const reset = command as unknown as Reset;
    resets.push(reset);
    return answer(reset);
  };
  return { ...made, resets, worktree: env.repo.get(made.builder).worktreePath as string };
}
/** The author's session is gone and the PR conflicts: an integrator is needed. */
function authorGone(id: string, pr: FakePr) {
  env.factory.data.updateItem(id, (i) => ({ ...i, builderSessionId: "deleted-session" }));
  pr.mergeable = "conflicting";
}
const integratorStarts = (pr: FakePr) =>
  env.starts.filter((s) => s.workKey === `factory:integrate:${pr.ref.number}`);
const pushAsks = (sessionId: string) =>
  env.messages
    .filter((m) => m.sessionId === sessionId && m.text.includes("Push your commits"))
    .map((m) => m.text);

describe("an integrator needed for a worktree that has commits never pushed", () => {
  it("stops for a person at once when no agent of the work is left to push them", async () => {
    const w = await inVerification(() => AHEAD);
    authorGone(w.id, w.pr);
    await tick();
    // One reset, asked to lose no commit, and it touched nothing.
    expect(w.resets).toHaveLength(1);
    expect(w.resets[0]).toMatchObject({
      cwd: w.worktree,
      ref: w.pr.headSha,
      keepCommitsAs: w.id,
    });
    expect(item(w.id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(item(w.id).reason).toMatch(
      /has 2 commits that were never pushed, so it wasn't reset for an agent to take it over/,
    );
    expect(item(w.id).reason).toMatch(/no agent of the work can push them/);
    expect(env.inbox.find(`inbox:factory-stuck:${w.id}`)).toMatchObject({
      status: "open",
      notify: "needs_you",
    });
    // No integrator started over those commits, and nobody was asked to push.
    expect(integratorStarts(w.pr)).toEqual([]);
    expect(env.messages.filter((m) => m.text.includes("Push your commits"))).toEqual([]);
    expect(item(w.id).setAside).toBeNull();
    // The next pass asks the runner nothing more (`factory-stuck-hold.test.ts` has the rest).
    await tick();
    expect(w.resets).toHaveLength(1);
    expect(integratorStarts(w.pr)).toEqual([]);
  });

  it("asks the work's agent to push when it is still there, and waits", async () => {
    const w = await inVerification(() => AHEAD);
    const taken = await takeOverWorktree(
      env.factory.ctx,
      env.project,
      env.factory.data.loopOrNew(env.project.id),
      item(w.id),
      { headSha: w.pr.headSha, headBranch: w.pr.headBranch } as FactoryPr,
    );
    expect(taken).toEqual({
      waiting: expect.stringMatching(
        /2 commits that were never pushed: its agent was asked to push them before an agent to take it over/,
      ),
    });
    const asks = pushAsks(w.builder);
    expect(asks).toHaveLength(1);
    expect(asks[0]).toContain("the agent that took the pull request over");
    expect(asks[0]).toContain("won't reset over commits that were never pushed");
    expect(item(w.id).stage).toBe("verifying");
    expect(item(w.id).setAside).toBeNull();
    expect(integratorStarts(w.pr)).toEqual([]);
  });
});

describe("an integrator needed for a worktree that has diverged from the pull request", () => {
  it("starts there after the worktree's commit is kept under a ref", async () => {
    const kept = (id: string) => ({
      ref: `refs/codefactory/set-aside/${id}/1`,
      commit: "10ca1c0ffee00000",
    });
    const w = await inVerification((r) => ({
      head: r.ref,
      changed: true,
      checkpoint: CP,
      relation: "diverged",
      setAside: kept(r.keepCommitsAs as string),
    }));
    authorGone(w.id, w.pr);
    await tick();
    expect(w.resets).toHaveLength(1);
    expect(w.resets[0]).toMatchObject({ ref: w.pr.headSha, keepCommitsAs: w.id });
    // The integrator started in the work's worktree, at the pull request's head.
    expect(integratorStarts(w.pr)).toHaveLength(1);
    expect(integratorStarts(w.pr)[0]).toMatchObject({
      workspace: { mode: "existing", path: w.worktree },
    });
    expect(item(w.id).stage).toBe("verifying");
    // The item records the checkpoint (the files) and the ref that keeps the commits.
    expect(item(w.id).setAside).toMatchObject({
      ref: CP.ref,
      head: w.pr.headSha,
      for: "takeover",
      commits: kept(w.id),
    });
  });
});
