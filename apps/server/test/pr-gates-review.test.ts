import type { Project, ProjectCheck, ProviderInfo } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { reviewerFor } from "../src/services/pr-gates/auto-review";
import { createPrGatesEnv, type PrGatesEnv } from "./support/pr-gates-env";

/**
 * The review CodeFactory starts by itself for a session's pull request (§9 Reviewing a
 * session, By default): gates first, then the review, and only once they passed on the head.
 */

let p: PrGatesEnv;
afterEach(async () => {
  await p?.close();
});

const TESTS: ProjectCheck = { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" };
const OFF = { commands: [], untilPass: false, maxRounds: 3 };

const record = (number: number) => p.gates.view(p.id(number)).record;
const setProject = (patch: Partial<Project>) => Object.assign(p.env.githubProject, patch);
/** The review's turn ends: it is no longer at work in the session's folder. */
const reviewEnds = (sessionId: string) =>
  p.env.repo.update(sessionId, (s) => ({ ...s, status: "idle" }));

const SUPPRESSED = {
  files: [
    {
      path: "src/a.ts",
      status: "modified",
      patch: "@@ -1,1 +1,2 @@\n export const a = 1;\n+// @ts-ignore",
      changes: 1,
    },
  ],
  complete: true,
};

describe("the default review of a session's pull request", () => {
  it("starts once the gates passed on the head, on another provider, and only once", async () => {
    p = createPrGatesEnv([TESTS]);
    const s = p.session(7);
    p.worktreeAt = "head1";
    await p.push(7, "head1");
    // Gates first: they ran before any review started.
    expect(p.ran).toEqual([{ head: "head1", command: "pnpm test" }]);
    expect(p.reviews).toEqual([
      { of: s.id, sessionId: expect.any(String), provider: "codex", auto: true, prHead: "head1" },
    ]);
    expect(record(7)?.review).toMatchObject({ sessionId: p.reviews[0]?.sessionId, head: "head1" });
    // The same head again starts no second one, also once the first has ended.
    await p.push(7, "head1");
    reviewEnds(p.reviews[0]?.sessionId as string);
    await p.push(7, "head1");
    expect(p.reviews).toHaveLength(1);
  });

  it("waits while a gate fails: the failure goes back, and the review is of the head that passes", async () => {
    p = createPrGatesEnv([TESTS]);
    const s = p.session(7);
    p.worktreeAt = "head1";
    p.exits["pnpm test"] = 1;
    await p.push(7, "head1");
    expect(p.sent.map((m) => m.sessionId)).toEqual([s.id]);
    expect(p.reviews).toEqual([]);
    expect(record(7)?.review).toBeNull();
    // The session fixes it and pushes: that head passes, and it is the one reviewed.
    p.worktreeAt = "head2";
    p.exits["pnpm test"] = 0;
    await p.push(7, "head2");
    expect(p.reviews).toMatchObject([{ of: s.id, prHead: "head2" }]);
  });

  it("waits while a finding is open, and starts once a person allowed it", async () => {
    p = createPrGatesEnv([]);
    p.session(7);
    p.worktreeAt = "head1";
    p.patches.head1 = SUPPRESSED;
    await p.push(7, "head1");
    expect(p.reviews).toEqual([]);
    const key = record(7)?.diffRules?.findings[0]?.key as string;
    p.gates.allow(p.id(7), { key, reason: "A known gap in the types" });
    await p.gates.idle();
    expect(p.reviews).toMatchObject([{ prHead: "head1" }]);
  });

  it("starts at once when the session's Checks switch is off, and runs no gate", async () => {
    p = createPrGatesEnv([TESTS]);
    const s = p.session(7, { checks: OFF });
    p.worktreeAt = "head1";
    p.exits["pnpm test"] = 1;
    await p.push(7, "head1");
    expect(p.ran).toEqual([]);
    expect(p.reviews).toMatchObject([{ of: s.id, auto: true, prHead: "head1" }]);
    expect(p.sent).toEqual([]);
  });

  it("waits for the gates when the worktree isn't at the head yet", async () => {
    p = createPrGatesEnv([TESTS]);
    p.session(7);
    p.worktreeAt = "local9";
    await p.push(7, "head1");
    expect(p.ran).toEqual([]);
    expect(p.reviews).toEqual([]);
  });

  it("waits while the session is mid-turn or has a message waiting", async () => {
    p = createPrGatesEnv([]);
    const s = p.session(7, { status: "running", checks: OFF });
    await p.push(7, "head1");
    expect(p.reviews).toEqual([]);
    p.env.repo.update(s.id, (x) => ({ ...x, status: "idle" }));
    p.busy.add(s.id);
    await p.push(7, "head1");
    expect(p.reviews).toEqual([]);
    p.busy.clear();
    await p.push(7, "head1");
    expect(p.reviews).toHaveLength(1);
  });

  it("is marked stale, stopped and started again when the head moves while it runs", async () => {
    p = createPrGatesEnv([TESTS]);
    p.session(7);
    p.worktreeAt = "head1";
    await p.push(7, "head1");
    const first = p.reviews[0]?.sessionId as string;
    // A push lands while the review is still at work: what it reads is no longer the head.
    p.worktreeAt = "head2";
    await p.push(7, "head2");
    expect(p.stopped).toEqual([first]);
    expect(p.env.repo.get(first).forkedFrom?.staleAt).toEqual(expect.any(String));
    // The new head's gates ran, and it got a review of its own.
    expect(p.ran.map((r) => r.head)).toEqual(["head1", "head2"]);
    expect(p.reviews).toMatchObject([{ prHead: "head1" }, { prHead: "head2" }]);
    expect(record(7)?.review).toMatchObject({ sessionId: p.reviews[1]?.sessionId, head: "head2" });
  });

  it("stops a review whose head moved, and waits for the new head's gates before the next one", async () => {
    p = createPrGatesEnv([TESTS]);
    const s = p.session(7);
    p.worktreeAt = "head1";
    await p.push(7, "head1");
    const first = p.reviews[0]?.sessionId as string;
    // The session pushes again mid-review, and this head fails its gate.
    p.worktreeAt = "head2";
    p.exits["pnpm test"] = 1;
    await p.push(7, "head2");
    // The old review is stopped (its head is gone), the failure goes to the session, and no
    // review starts on a head that failed.
    expect(p.stopped).toEqual([first]);
    expect(p.sent.map((m) => m.sessionId)).toEqual([s.id]);
    expect(p.reviews).toHaveLength(1);
    expect(record(7)?.review).toBeNull();
    // The session fixes it: the gates pass on head3, and only then is it reviewed.
    p.worktreeAt = "head3";
    p.exits["pnpm test"] = 0;
    await p.push(7, "head3");
    expect(p.ran.map((r) => r.head)).toEqual(["head1", "head2", "head3"]);
    expect(p.reviews).toMatchObject([{ prHead: "head1" }, { prHead: "head3" }]);
    expect(p.stopped).toEqual([first]);
  });

  it("stays the pull request's one review once it finished: a later head gets none", async () => {
    p = createPrGatesEnv([TESTS]);
    p.session(7);
    p.worktreeAt = "head1";
    await p.push(7, "head1");
    const first = p.reviews[0]?.sessionId as string;
    reviewEnds(first);
    p.worktreeAt = "head2";
    await p.push(7, "head2");
    expect(p.stopped).toEqual([]);
    expect(p.env.repo.get(first).forkedFrom?.staleAt).toBeUndefined();
    expect(p.reviews).toHaveLength(1);
    // Its gates still ran on the new head.
    expect(p.ran.map((r) => r.head)).toEqual(["head1", "head2"]);
  });
});

describe("who gets a default review", () => {
  it("follows the project's switch, and is off in a Manual project that hasn't said", async () => {
    p = createPrGatesEnv([]);
    p.session(7, { checks: OFF });
    setProject({ sessionReview: false });
    await p.push(7, "head1");
    expect(p.reviews).toEqual([]);
    // Switched on again: the next look starts it.
    setProject({ sessionReview: true });
    await p.push(7, "head1");
    expect(p.reviews).toHaveLength(1);

    p.session(8, { checks: OFF });
    setProject({ autonomyMode: "manual", sessionReview: undefined });
    await p.push(8, "head1");
    expect(p.reviews).toHaveLength(1);
    setProject({ sessionReview: true });
    await p.push(8, "head1");
    expect(p.reviews).toHaveLength(2);
  });

  it("is never a read-only session, a review, or a session the factory started", async () => {
    p = createPrGatesEnv([]);
    p.session(7, { autonomy: "read_only" });
    p.session(8, { forkedFrom: { sessionId: "s0", checkpoint: null, kind: "review" } });
    p.session(9, { startedBy: { kind: "pm", id: "factory" }, checks: OFF });
    for (const number of [7, 8, 9]) await p.push(number, "head1");
    expect(p.reviews).toEqual([]);
  });

  it("runs on the first other provider that can review now, else the session's own", () => {
    const info = (id: string, readOnly = true) =>
      ({ id, displayName: id, models: [], capabilities: { readOnly } }) as unknown as ProviderInfo;
    const all = [info("claude"), info("plain", false), info("codex"), info("gemini")];
    const ready = () => true;
    expect(reviewerFor({ provider: "claude" }, all, ready)).toBe("codex");
    // One that can't run now is passed over; one that can't enforce read-only never reviews.
    expect(reviewerFor({ provider: "claude" }, all, (id) => id !== "codex")).toBe("gemini");
    const own = [info("claude"), info("plain", false)];
    expect(reviewerFor({ provider: "claude" }, own, ready)).toBe("claude");
    expect(reviewerFor({ provider: "plain" }, [info("plain", false)], ready)).toBeNull();
    expect(reviewerFor({ provider: "claude" }, all, () => false)).toBeNull();
  });

  it("gets none while no provider can review, and one once a provider can", async () => {
    p = createPrGatesEnv([]);
    p.session(7, { checks: OFF });
    p.unrunnable = new Set(["fake", "codex"]);
    await p.push(7, "head1");
    expect(p.reviews).toEqual([]);
    expect(record(7)?.review ?? null).toBeNull();
    p.unrunnable.clear();
    await p.push(7, "head1");
    expect(p.reviews).toMatchObject([{ provider: "codex" }]);
  });
});
