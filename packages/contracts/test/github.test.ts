import { describe, expect, it } from "vitest";
import {
  EventEnvelope,
  GITHUB_EVENT_TYPES,
  GithubIssue,
  GithubListQuery,
  GithubPr,
  GithubPrDetails,
  GithubPrDiff,
  GithubReview,
  githubPrId,
  MergePrRequest,
  parseGithubPrId,
  SecretKey,
  SessionGithubResponse,
  TriageIssueRequest,
} from "../src";

const ts = "2026-11-07T10:00:00.000Z";

const roundTrip = <T>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(schema.parse(value))));

const issue: GithubIssue = {
  projectId: "p1",
  number: 3,
  title: "Bug",
  state: "open",
  url: "https://github.com/acme/widgets/issues/3",
  labels: ["bug"],
  author: "octo",
  body: null,
  comments: 0,
  createdAt: ts,
  updatedAt: ts,
  closedAt: null,
  sessionIds: [],
};

const pr: GithubPr = {
  id: "p1:4",
  projectId: "p1",
  number: 4,
  title: "Fix bug",
  state: "open",
  url: "https://github.com/acme/widgets/pull/4",
  author: "octo",
  headBranch: "codefactory/fix",
  baseBranch: "main",
  headSha: "abc",
  checks: {
    state: "failure",
    total: 1,
    passed: 0,
    failed: 1,
    pending: 0,
    checks: [{ name: "ci", status: "completed", conclusion: "failure", url: null }],
  },
  reviewDecision: "review_required",
  reviews: [],
  mergeable: "mergeable",
  linkedIssues: [3],
  commits: [{ sha: "abc", message: "fix" }],
  sessionId: "s1",
  createdAt: ts,
  updatedAt: ts,
  mergedAt: null,
  closedAt: null,
};

describe("github contracts", () => {
  it("round-trips entities", () => {
    expect(GithubIssue.parse(JSON.parse(JSON.stringify(issue)))).toEqual(issue);
    expect(GithubPr.parse(JSON.parse(JSON.stringify(pr)))).toEqual(pr);
  });

  it("round-trips why an issue was closed, and reads issues stored without it (#265)", () => {
    const closed: GithubIssue = {
      ...issue,
      state: "closed",
      closedAt: ts,
      stateReason: "duplicate",
    };
    expect(GithubIssue.parse(JSON.parse(JSON.stringify(closed)))).toEqual(closed);
    expect(GithubIssue.parse(issue).stateReason).toBeUndefined();
    expect(GithubIssue.safeParse({ ...closed, stateReason: "reopened" }).success).toBe(false);
  });

  it("round-trips a review's author association, and reads reviews stored without it", () => {
    const review: GithubReview = {
      id: "r1",
      author: "lee",
      authorAssociation: "collaborator",
      state: "changes_requested",
      body: "Add a test.",
      submittedAt: ts,
      url: null,
    };
    const withReview = { ...pr, reviews: [review] };
    expect(GithubPr.parse(JSON.parse(JSON.stringify(withReview)))).toEqual(withReview);
    const { authorAssociation: _, ...stored } = review;
    expect(GithubReview.parse(stored).authorAssociation).toBeUndefined();
    expect(GithubReview.safeParse({ ...review, authorAssociation: "OWNER" }).success).toBe(false);
  });

  it("round-trips PR details and the PR diff", () => {
    const details: GithubPrDetails = {
      ...pr,
      body: "Fixes #3",
      additions: 4,
      deletions: 1,
      changedFiles: 3001,
      files: [
        { path: "src/a.ts", status: "modified", additions: 3, deletions: 1 },
        {
          path: "src/b.ts",
          previousPath: "src/old-b.ts",
          status: "renamed",
          additions: 1,
          deletions: 0,
        },
      ],
    };
    expect(GithubPrDetails.parse(JSON.parse(JSON.stringify(details)))).toEqual(details);
    // GitHub's merge state (#301): round-trips, and a state this build doesn't know is unknown.
    const behind: GithubPrDetails = { ...details, mergeState: "behind" };
    expect(GithubPrDetails.parse(JSON.parse(JSON.stringify(behind)))).toEqual(behind);
    expect(GithubPrDetails.parse(details).mergeState).toBeUndefined();
    expect(GithubPrDetails.parse({ ...details, mergeState: "queued" }).mergeState).toBe("unknown");
    const diff: GithubPrDiff = {
      headSha: "abc",
      changedFiles: 2,
      files: [
        {
          path: "src/a.ts",
          status: "modified",
          additions: 1,
          deletions: 1,
          patch:
            "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n",
        },
        { path: "logo.png", status: "added", additions: 0, deletions: 0, patch: null },
      ],
    };
    expect(GithubPrDiff.parse(JSON.parse(JSON.stringify(diff)))).toEqual(diff);
    expect(() =>
      GithubPrDiff.parse({ ...diff, files: [{ path: "x", status: "added" }] }),
    ).toThrow();
  });

  it("parses every GitHub domain event in the envelope union", () => {
    expect(GITHUB_EVENT_TYPES).toContain("pr.checks_failed");
    const base = { seq: 1, sessionId: "s1", ts };
    const parsed = EventEnvelope.parse({ ...base, type: "pr.checks_failed", payload: { pr } });
    expect(parsed.type).toBe("pr.checks_failed");
    expect(
      EventEnvelope.parse({
        ...base,
        sessionId: null,
        type: "issue.labeled",
        payload: { issue, added: ["bug"] },
      }).type,
    ).toBe("issue.labeled");
    expect(
      EventEnvelope.parse({
        ...base,
        type: "github.synced",
        payload: { projectId: "p1", issues: [issue], prs: [pr] },
      }).type,
    ).toBe("github.synced");
    const comment = {
      id: 9,
      author: "lee",
      body: "Any update?",
      createdAt: ts,
      url: "https://github.com/acme/widgets/issues/3#issuecomment-9",
      fromCodeFactory: false,
    };
    const commented = EventEnvelope.parse({
      ...base,
      sessionId: null,
      type: "issue.commented",
      payload: { issue, comments: [comment] },
    });
    expect(commented.type === "issue.commented" && commented.payload.comments).toEqual([comment]);
    const requested = EventEnvelope.parse({
      ...base,
      type: "pr.review_requested",
      payload: { pr: { ...pr, requestedReviewers: ["lee"] }, reviewers: ["lee"] },
    });
    expect(requested.type === "pr.review_requested" && requested.payload.reviewers).toEqual([
      "lee",
    ]);
    const review = {
      id: "r1",
      author: "lee",
      authorAssociation: "none",
      state: "changes_requested",
      body: "Fix it",
      submittedAt: ts,
      url: null,
    };
    // The account the review was read with; older events have none.
    for (const viewer of [{ viewer: "octo" }, { viewer: null }, {}]) {
      const submitted = { ...base, type: "review.submitted", payload: { pr, review, ...viewer } };
      expect(EventEnvelope.parse(submitted)).toEqual(submitted);
    }
  });

  it("builds and parses PR ids", () => {
    expect(githubPrId("p:1-2", 7)).toBe("p:1-2:7");
    expect(parseGithubPrId("p:1-2:7")).toEqual({ projectId: "p:1-2", number: 7 });
    expect(parseGithubPrId("nope")).toBeNull();
    expect(parseGithubPrId("p:0")).toBeNull();
  });

  it("takes a merge allowance with a reason and the head it covers, and refuses the rest", () => {
    const allowed = MergePrRequest.parse({
      sha: "abc1234",
      allowRedGates: { reason: "  Fixed next  " },
    });
    expect(roundTrip(MergePrRequest, allowed)).toEqual({
      method: "squash",
      sha: "abc1234",
      allowRedGates: { reason: "Fixed next" },
    });
    const bad = (req: unknown) => MergePrRequest.safeParse(req).success;
    expect(bad({ sha: "abc1234", allowRedGates: { reason: "  " } })).toBe(false);
    expect(bad({ sha: "abc1234", allowRedGates: {} })).toBe(false);
    expect(bad({ sha: "abc1234", allowRedGates: { reason: "x".repeat(501) } })).toBe(false);
  });

  it("refuses an allowance that names no head", () => {
    const noSha = MergePrRequest.safeParse({ allowRedGates: { reason: "Fixed next" } });
    expect(noSha.success).toBe(false);
    expect(noSha.error?.issues[0]).toMatchObject({ path: ["sha"] });
    // An empty sha names nothing either; a merge with no allowance needs no sha.
    expect(
      MergePrRequest.safeParse({ sha: "", allowRedGates: { reason: "Fixed next" } }).success,
    ).toBe(false);
    expect(MergePrRequest.safeParse({ method: "squash" }).success).toBe(true);
  });

  it("applies request defaults", () => {
    expect(MergePrRequest.parse({})).toEqual({ method: "squash" });
    expect(GithubListQuery.parse({ limit: "5" })).toEqual({ state: "open", limit: 5 });
    expect(TriageIssueRequest.parse({ decision: "needs_info" })).toEqual({
      decision: "needs_info",
      labels: [],
      removeLabels: [],
      close: false,
    });
    expect(SecretKey.options).toContain("github.token");
  });
  it("lists a session's earlier pull requests beside its newest, none by default", () => {
    const connection = { connected: true, source: "gh", login: "me", message: null };
    const base = { connection, issue: null, pr: null };
    expect(SessionGithubResponse.parse(base).earlier).toEqual([]);
    const earlier = [
      { number: 9, url: "https://github.com/o/r/pull/9", state: "merged", title: "First" },
    ];
    expect(roundTrip(SessionGithubResponse, { ...base, earlier }).earlier).toEqual(earlier);
  });
});
