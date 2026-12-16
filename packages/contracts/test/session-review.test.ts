import { describe, expect, it } from "vitest";
import {
  CancelReviewResponse,
  ForkOrigin,
  PrGateRecord,
  Project,
  SessionDetail,
  SessionReviewHold,
  SessionUsage,
  sessionReviewByDefault,
  sessionReviewOn,
  UpdateProjectRequest,
} from "../src";
import { sampleSession, ts } from "./fixtures";

/** Reviews of a session outside the factory (§9): the hold, the switch and the cost line. */

const roundTrip = <T>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(schema.parse(value))));

describe("a review in the session's own folder", () => {
  it("round-trips its origin, and reads one from before as having its own worktree", () => {
    const inPlace = {
      sessionId: "s0",
      checkpoint: 3,
      kind: "review" as const,
      inPlace: true,
      auto: true,
      prHead: "abc1234",
      staleAt: ts,
    };
    expect(roundTrip(ForkOrigin, inPlace)).toEqual(inPlace);
    const before = { sessionId: "s0", checkpoint: 3, kind: "review" as const };
    const parsed = roundTrip(ForkOrigin, before);
    expect(parsed).toEqual(before);
    expect(parsed.inPlace).toBeUndefined();
    expect(ForkOrigin.safeParse({ ...inPlace, prHead: "" }).success).toBe(false);
  });

  it("round-trips the hold on the session's detail, absent on an older server's", () => {
    const hold = { sessionId: "r1", provider: "codex", auto: false, startedAt: ts };
    expect(roundTrip(SessionReviewHold, hold)).toEqual(hold);
    const detail = {
      session: sampleSession,
      usage: null,
      followups: null,
      startMeta: null,
      queuedMessages: 2,
    };
    expect(roundTrip(SessionDetail, { ...detail, review: hold }).review).toEqual(hold);
    expect(roundTrip(SessionDetail, { ...detail, review: null }).review).toBeNull();
    expect(roundTrip(SessionDetail, detail).review).toBeUndefined();
    expect(roundTrip(CancelReviewResponse, { cancelled: 1 })).toEqual({ cancelled: 1 });
    expect(CancelReviewResponse.safeParse({ cancelled: -1 }).success).toBe(false);
  });
});

describe("the review CodeFactory starts by itself", () => {
  it("is on in Assisted and off elsewhere, unless the project says", () => {
    expect(sessionReviewByDefault("assisted")).toBe(true);
    expect(sessionReviewByDefault("manual")).toBe(false);
    expect(sessionReviewByDefault("software_factory")).toBe(false);
    expect(sessionReviewByDefault("dark_factory")).toBe(false);
    expect(sessionReviewOn({ autonomyMode: "assisted" })).toBe(true);
    expect(sessionReviewOn({ autonomyMode: "assisted", sessionReview: false })).toBe(false);
    expect(sessionReviewOn({ autonomyMode: "manual", sessionReview: true })).toBe(true);
    expect(sessionReviewOn({ autonomyMode: "manual", sessionReview: undefined })).toBe(false);
  });

  it("is a project setting that parses when absent, and a patch that can clear it", () => {
    const project = {
      id: "p1",
      name: "app",
      slug: "app",
      path: "/tmp/app",
      kind: "local",
      defaultBranch: "main",
      defaultProvider: null,
      autonomy: null,
      timezone: null,
      createdAt: ts,
      updatedAt: ts,
      archivedAt: null,
    };
    expect(roundTrip(Project, project).sessionReview).toBeUndefined();
    expect(roundTrip(Project, { ...project, sessionReview: false }).sessionReview).toBe(false);
    expect(UpdateProjectRequest.parse({ sessionReview: true }).sessionReview).toBe(true);
    expect(UpdateProjectRequest.parse({ sessionReview: null }).sessionReview).toBeNull();
    expect(UpdateProjectRequest.parse({}).sessionReview).toBeUndefined();
    expect(roundTrip(Project, { ...project, assistantAllPrs: true }).assistantAllPrs).toBe(true);
    expect(roundTrip(UpdateProjectRequest, { assistantAllPrs: false })).toEqual({
      assistantAllPrs: false,
    });
    expect(UpdateProjectRequest.safeParse({ assistantAllPrs: "yes" }).success).toBe(false);
  });

  it("is recorded once on the pull request's record, with the head it covers", () => {
    const record = { id: "p1:7", projectId: "p1", number: 7, createdAt: ts, updatedAt: ts };
    expect(roundTrip(PrGateRecord, record).review).toBeNull();
    const review = { sessionId: "r1", head: "abc1234", at: ts };
    expect(roundTrip(PrGateRecord, { ...record, review }).review).toEqual(review);
    expect(PrGateRecord.safeParse({ ...record, review: { ...review, head: "" } }).success).toBe(
      false,
    );
  });
});

describe("what a session's reviews cost", () => {
  it("is a line of its own beside the session's totals, absent when never reviewed", () => {
    const totals = {
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      costUsd: 0.4,
      estimatedCostUsd: 0,
      unpricedTurns: 0,
      turns: 1,
      sessions: 1,
      cacheHitRate: 0,
    };
    const usage = { sessionId: "s1", totals, billing: "api", turns: [] };
    expect(roundTrip(SessionUsage, usage).reviews).toBeUndefined();
    const reviewed = roundTrip(SessionUsage, { ...usage, reviews: { sessions: 2, totals } });
    expect(reviewed.reviews).toEqual({ sessions: 2, totals });
    expect(reviewed.totals).toEqual(totals);
    // How many were stopped rides along; an older server says nothing and it reads as absent.
    const stopped = roundTrip(SessionUsage, {
      ...usage,
      reviews: { sessions: 2, totals, stopped: 1 },
    });
    expect(stopped.reviews?.stopped).toBe(1);
    expect(reviewed.reviews?.stopped).toBeUndefined();
    expect(
      SessionUsage.safeParse({ ...usage, reviews: { sessions: 1, totals, stopped: -1 } }).success,
    ).toBe(false);
    expect(SessionUsage.safeParse({ ...usage, reviews: { sessions: 0, totals } }).success).toBe(
      false,
    );
  });
});
