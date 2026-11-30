import { afterEach, describe, expect, it } from "vitest";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { APPROVE, factorySteps } from "./support/factory-steps";

/**
 * A reset of the work's worktree to its pull request's head loses no commit (§10.1, One
 * worktree per piece of work). The runner says how the worktree's commit stood to that head:
 * behind it is a fast-forward; ahead of it (commits never pushed) nothing is reset and the
 * work's agent is asked to push; diverged, its commit is kept under a ref first, the item
 * records the ref and the agent's next brief names it.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, verifying, review, failed, readAgainSoon } = factorySteps(() => env);

const CP = { index: 4, ref: "refs/codefactory/checkpoints/builder/4", commit: "c0ffee1234567890" };
const reviewStarts = () => env.starts.filter((s) => s.workKey?.startsWith("factory:review:"));
const toBuilder = (builder: string) =>
  env.messages.filter((m) => m.sessionId === builder).map((m) => m.text);
const pushAsks = (builder: string) =>
  toBuilder(builder).filter((t) => t.includes("Push your commits"));

type Reset = { ref: string; keepCommitsAs?: string };

/**
 * A stopped item whose pull request got a new head, so it is re-reviewed (a clean review) with
 * its builder's worktree on disk. `answer` is what the runner says to each `workspace.reset`.
 */
async function reReviewDue(
  answer: (reset: Reset) => unknown,
  runner: "current" | "old" | "bare" = "current",
) {
  env = createFactoryEnv();
  env.oldRunner = runner === "old";
  env.bareResetAnswers = runner === "bare";
  await enable();
  const made = await verifying("success");
  env.ranTurn(made.builder);
  review(made.id, { ...APPROVE, verdict: "request_changes" });
  failed(made.id);
  await env.setStatus(item(made.id).reviewerSessionId as string, "idle");
  env.factory.data.updateItem(made.id, (i) => ({
    ...i,
    sessionsArchivedAt: env.now().toISOString(),
  }));
  const resets: Reset[] = [];
  env.runnerAnswers["workspace.reset"] = (command) => {
    const reset = command as unknown as Reset;
    resets.push(reset);
    return answer(reset);
  };
  env.gh.push(made.pr, "pushed-outside", ["src/extra.ts"]);
  readAgainSoon(made.id);
  const reviews = reviewStarts().length;
  return { ...made, resets, reviews };
}
const ticksUntil = async (done: () => boolean, most = 4) => {
  for (let n = 0; n < most && !done(); n++) await tick();
};
/** Whether the item stopped for a person (it was `failed`, as a review failure, before). */
const stuck = (id: string) => item(id).failureKind === "stuck";
const AHEAD = { head: "local-2", changed: false, relation: "ahead", ahead: 2 };

describe("the worktree is behind the pull request's head", () => {
  it("is fast-forwarded: the reset is asked to lose no commit, and the review starts", async () => {
    const w = await reReviewDue((r) => ({
      head: r.ref,
      changed: true,
      checkpoint: CP,
      relation: "behind",
    }));
    await ticksUntil(() => reviewStarts().length > w.reviews);
    // Every reset names the item, so a diverged commit would be kept under its ref.
    expect(w.resets).toHaveLength(1);
    expect(w.resets[0]).toMatchObject({ ref: "pushed-outside", keepCommitsAs: w.id });
    expect(reviewStarts()).toHaveLength(w.reviews + 1);
    // The files that were there are in the checkpoint; no commits were set aside.
    expect(item(w.id).setAside).toMatchObject({ ref: CP.ref, head: "pushed-outside" });
    expect(item(w.id).setAside?.commits).toBeUndefined();
    expect(pushAsks(w.builder)).toEqual([]);
    expect(item(w.id).stage).toBe("verifying");
  });
});

describe("the worktree is ahead: it has commits that were never pushed", () => {
  it("is not reset: the work's agent is asked to push, once, and the review waits", async () => {
    const w = await reReviewDue(() => AHEAD);
    await ticksUntil(() => pushAsks(w.builder).length > 0);
    const asks = pushAsks(w.builder);
    expect(asks).toHaveLength(1);
    expect(asks[0]).toContain("has 2 commits that are not on your pull request");
    expect(asks[0]).toContain("won't reset over commits that were never pushed");
    // Nothing was moved aside, no reviewer started, and the item says what it waits for.
    expect(item(w.id).setAside).toBeNull();
    expect(reviewStarts()).toHaveLength(w.reviews);
    expect(item(w.id).stage).toBe("verifying");
    expect(item(w.id).note).toMatch(/2 commits that were never pushed: its agent was asked/);
    // While it works on that, the runner isn't asked again and it isn't asked twice.
    const asked = w.resets.length;
    await tick();
    await tick();
    expect(w.resets).toHaveLength(asked);
    expect(pushAsks(w.builder)).toHaveLength(1);
    expect(reviewStarts()).toHaveLength(w.reviews);
  });

  it("stops for a person when the agent was asked and the commits are still there", async () => {
    const w = await reReviewDue(() => AHEAD);
    await ticksUntil(() => pushAsks(w.builder).length > 0);
    // Its turn ends without a push (the head is the same), and the grace period passes.
    await env.setStatus(w.builder, "idle");
    const grace = env.factory.data.loopOrNew(env.project.id).tuning.idleGraceMin;
    env.clock.offsetMs += (grace + 1) * 60_000;
    readAgainSoon(w.id);
    await ticksUntil(() => stuck(w.id));
    expect(item(w.id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(item(w.id).reason).toMatch(/has 2 commits that were never pushed, so it wasn't reset/);
    expect(item(w.id).reason).toMatch(/asked to push them and didn't/);
    // Still no reset moved anything, and no reviewer read a stale tree.
    expect(pushAsks(w.builder)).toHaveLength(1);
    expect(item(w.id).setAside).toBeNull();
    expect(reviewStarts()).toHaveLength(w.reviews);
  });

  it("goes on once the push made a new head the worktree is at", async () => {
    let pushed = false;
    const w = await reReviewDue((r) =>
      pushed ? { head: r.ref, changed: false, relation: "same" } : AHEAD,
    );
    await ticksUntil(() => pushAsks(w.builder).length > 0);
    // The agent pushes: the pull request's head is now the worktree's commit.
    pushed = true;
    env.gh.push(w.pr, "local-2", ["src/extra.ts", "src/more.ts"]);
    await env.setStatus(w.builder, "idle");
    readAgainSoon(w.id);
    await ticksUntil(() => reviewStarts().length > w.reviews, 6);
    expect(reviewStarts()).toHaveLength(w.reviews + 1);
    expect(w.resets.at(-1)?.ref).toBe("local-2");
    expect(item(w.id).stage).toBe("verifying");
    expect(item(w.id).setAside).toBeNull();
    expect(pushAsks(w.builder)).toHaveLength(1);
  });
});

describe("the worktree has diverged from the pull request's head", () => {
  it("is reset after its commit is kept under a ref, which the next brief names", async () => {
    const kept = (id: string) => ({
      ref: `refs/codefactory/set-aside/${id}/1`,
      commit: "10ca1c0ffee00000",
    });
    const w = await reReviewDue((r) => ({
      head: r.ref,
      changed: true,
      checkpoint: CP,
      relation: "diverged",
      setAside: kept(r.keepCommitsAs as string),
    }));
    await ticksUntil(() => reviewStarts().length > w.reviews);
    expect(w.resets).toHaveLength(1);
    expect(w.resets[0]).toMatchObject({ ref: "pushed-outside", keepCommitsAs: w.id });
    // The item records the checkpoint (its files) and the ref that keeps its commits.
    expect(item(w.id).setAside).toMatchObject({
      ref: CP.ref,
      head: "pushed-outside",
      for: "review",
      commits: kept(w.id),
    });
    // Nobody is asked to push: the reset went ahead, and the review is of the new head.
    expect(pushAsks(w.builder)).toEqual([]);
    expect(reviewStarts()).toHaveLength(w.reviews + 1);

    // The builder's next brief names both, once.
    const before = toBuilder(w.builder).length;
    await ticksUntil(() => Boolean(item(w.id).reviewerSessionId));
    review(w.id, { ...APPROVE, verdict: "request_changes" });
    await tick();
    const briefs = toBuilder(w.builder).slice(before);
    expect(briefs).toHaveLength(1);
    expect(briefs[0]).toContain(`kept in the checkpoint \`${CP.ref}\``);
    expect(briefs[0]).toContain("**Your worktree had commits the pull request didn't have.**");
    expect(briefs[0]).toContain(`kept, as commits, under \`${kept(w.id).ref}\``);
    expect(briefs[0]).toContain(`git log HEAD..${kept(w.id).ref}`);
    expect(item(w.id).setAside).toBeNull();
  });
});

describe("a runner from before a reset could be asked to lose no commit", () => {
  it("is sent no reset: its welcome doesn't say it can, and the item stops", async () => {
    // Such a runner ignores the option and resets whatever is there, so it is never asked.
    const w = await reReviewDue((r) => ({ head: r.ref, changed: true, checkpoint: CP }), "old");
    await ticksUntil(() => stuck(w.id));
    expect(w.resets).toEqual([]);
    expect(item(w.id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(item(w.id).reason).toMatch(/could drop commits that were never pushed/);
    expect(item(w.id).reason).toMatch(/restart CodeFactory's runner/);
    expect(item(w.id).reason).toMatch(/Nothing was reset/);
    // Nothing moved, so nothing was set aside, and no reviewer read a stale tree.
    expect(item(w.id).setAside).toBeNull();
    expect(reviewStarts()).toHaveLength(w.reviews);
    expect(env.inbox.find(`inbox:factory-stuck:${w.id}`)).toMatchObject({ status: "open" });
    // Later passes ask it nothing either.
    await tick();
    await tick();
    expect(w.resets).toEqual([]);
  });
});

describe("a runner that doesn't say how the worktree stood", () => {
  it("is never taken as safe: the item stops for a person, and no review starts", async () => {
    // It said its reset drops no commit, and then answered without saying what it found.
    const w = await reReviewDue((r) => ({ head: r.ref, changed: true, checkpoint: CP }), "bare");
    await ticksUntil(() => stuck(w.id));
    expect(item(w.id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(item(w.id).reason).toMatch(/didn't say whether the worktree had commits of its own/);
    expect(item(w.id).reason).toMatch(/restart CodeFactory's runner/);
    expect(reviewStarts()).toHaveLength(w.reviews);
    // What it moved is still named: the checkpoint it took holds the files, and its parent
    // is the commit the worktree was at.
    expect(item(w.id).setAside).toMatchObject({ ref: CP.ref, head: "pushed-outside" });
  });

  it("stops also when it says diverged without the ref that keeps the commit", async () => {
    const w = await reReviewDue((r) => ({
      head: r.ref,
      changed: true,
      checkpoint: CP,
      relation: "diverged",
    }));
    await ticksUntil(() => stuck(w.id));
    expect(item(w.id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(item(w.id).reason).toMatch(/didn't say whether the worktree had commits of its own/);
    expect(reviewStarts()).toHaveLength(w.reviews);
  });
});
