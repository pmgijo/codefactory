import type { FactoryItem } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { setAsideLines, withSetAside } from "../src/services/factory/set-aside";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { APPROVE, factorySteps } from "./support/factory-steps";

/**
 * A reset of the work's worktree for a clean review moves what was in it aside (§10.1, One
 * worktree per piece of work): after a checkpoint, never while anyone is mid-turn there, and the
 * builder's next brief names the checkpoint its files went to.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, verifying, review, failed, readAgainSoon } = factorySteps(() => env);

const CP = { index: 4, ref: "refs/codefactory/checkpoints/builder/4", commit: "c0ffee1234567890" };
const reviewStarts = () => env.starts.filter((s) => s.workKey?.startsWith("factory:review:"));

/**
 * A stopped item whose pull request got a new head, so it is re-reviewed (a clean review) with
 * its builder's worktree still on disk. `reset` answers the runner's `workspace.reset`.
 */
async function reReviewDue(reset: (ref: string) => unknown) {
  env = createFactoryEnv();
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
  const resets: string[] = [];
  env.runnerAnswers["workspace.reset"] = (command) => {
    const ref = String((command as unknown as { ref: string }).ref);
    resets.push(ref);
    return reset(ref);
  };
  env.gh.push(made.pr, "pushed-outside", ["src/extra.ts"]);
  readAgainSoon(made.id);
  return { ...made, resets };
}
const moved = (ref: string) => ({ head: ref, changed: true, checkpoint: CP });
const toBuilder = (builder: string) =>
  env.messages.filter((m) => m.sessionId === builder).map((m) => m.text);

describe("a clean review that moves uncommitted work aside", () => {
  it("records the checkpoint, and the builder's next brief names it, once", async () => {
    const { id, builder, resets } = await reReviewDue(moved);
    for (let n = 0; n < 3 && resets.length === 0; n++) await tick();
    expect(resets).toEqual(["pushed-outside"]);
    expect(item(id).setAside).toMatchObject({
      ref: CP.ref,
      commit: CP.commit,
      head: "pushed-outside",
      for: "review",
    });
    const before = toBuilder(builder).length;
    // The fresh reviewer asks for changes: the revise round is the builder's next brief.
    for (let n = 0; n < 3 && !item(id).reviewerSessionId; n++) await tick();
    review(id, { ...APPROVE, verdict: "request_changes" });
    await tick();
    const briefs = toBuilder(builder).slice(before);
    expect(briefs).toHaveLength(1);
    expect(briefs[0]).toMatch(/^\*\*Revise\*\*/);
    expect(briefs[0]).toContain("**Your worktree was reset** to `pushed-outsi`");
    expect(briefs[0]).toContain(`kept in the checkpoint \`${CP.ref}\``);
    expect(briefs[0]).toContain(`git restore --source=${CP.ref} -- <path>`);
    // Told once: the record is cleared, and a later brief doesn't repeat it.
    expect(item(id).setAside).toBeNull();
  });

  it("records nothing when the worktree was already at the head and clean", async () => {
    const { id, resets } = await reReviewDue((ref) => ({ head: ref, changed: false }));
    for (let n = 0; n < 3 && resets.length === 0; n++) await tick();
    expect(resets).toHaveLength(1);
    expect(item(id).setAside).toBeNull();
  });

  it("waits for the builder's turn also when another session owns the worktree", async () => {
    const { id, builder, resets } = await reReviewDue(moved);
    // An integrator took the pull request over and works in the first builder's worktree.
    const worktree = env.repo.get(builder).worktreePath as string;
    const reviews = reviewStarts().length;
    const started = await env.factory.ctx.sessions.startIntegrator(
      item(id),
      { number: item(id).pr?.number as number, headBranch: "codefactory/pr-100" },
      "Take it over",
      { provider: "claude", model: null, effort: null },
      { path: worktree, baseBranch: "main" },
    );
    const integrator = (started as { sessionId: string }).sessionId;
    env.factory.data.updateItem(id, (i) => ({
      ...i,
      builderSessionId: integrator,
      worktree: { sessionId: builder, since: env.now().toISOString() },
    }));
    expect(env.repo.get(integrator)).toMatchObject({ status: "running", cwd: worktree });
    await tick();
    await tick();
    expect(resets).toEqual([]);
    expect(reviewStarts()).toHaveLength(reviews);
    await env.setStatus(integrator, "idle");
    for (let n = 0; n < 3 && resets.length === 0; n++) await tick();
    expect(resets).toEqual(["pushed-outside"]);
  });

  it("never resets while the builder is mid-turn: the review waits for it", async () => {
    const { id, builder, resets } = await reReviewDue(moved);
    const reviews = reviewStarts().length;
    await env.setStatus(builder, "running");
    await tick();
    await tick();
    await tick();
    expect(resets).toEqual([]);
    expect(reviewStarts()).toHaveLength(reviews);
    expect(item(id).setAside).toBeNull();
    expect(item(id).stage).toBe("verifying");
    // Its turn ends: the reset runs, then the reviewer starts.
    await env.setStatus(builder, "idle");
    for (let n = 0; n < 3 && reviewStarts().length === reviews; n++) await tick();
    expect(resets).toEqual(["pushed-outside"]);
    expect(reviewStarts()).toHaveLength(reviews + 1);
  });
});

describe("what a brief says about a reset", () => {
  const aside: FactoryItem["setAside"] = {
    ref: CP.ref,
    commit: CP.commit,
    head: "abc1234def5678",
    for: "gates",
    at: "2026-11-30T09:00:00.000Z",
  };

  it("is nothing when nothing was set aside, and names the reason otherwise", () => {
    expect(setAsideLines({ setAside: null })).toEqual([]);
    expect(withSetAside({ setAside: null }, "**Revise**: x")).toBe("**Revise**: x");
    const text = withSetAside({ setAside: aside }, "**Rebase**: y");
    expect(text.startsWith("**Rebase**: y\n")).toBe(true);
    expect(text).toContain("for the pull request gates, which run on the pull request's head");
    expect(text).toContain(`git diff HEAD ${CP.ref}`);
    expect(withSetAside({ setAside: { ...aside, for: "review" } }, "z")).toContain(
      "for a review that had to see the pull request's head as it is",
    );
  });
});
