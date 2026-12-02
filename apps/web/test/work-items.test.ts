import type { FactoryWorkItem, GithubIssue, JiraTask, Session } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { fromIssue, fromJira, workMatches, workStatus } from "@/lib/work-items";

const issue = {
  number: 42,
  title: "Export invoices as CSV",
  url: "https://github.com/a/b/issues/42",
  labels: ["feature"],
  author: "dana",
  updatedAt: "2026-12-01T10:00:00.000Z",
  sessionIds: [],
} as unknown as GithubIssue;
const task = {
  key: "BILL-7",
  summary: "Refund partial payments",
  url: "https://acme.atlassian.net/browse/BILL-7",
  type: "Story",
  priority: "High",
  assignee: "Gijo",
  updatedAt: null,
} as unknown as JiraTask;

let n = 0;
const session = (over: Partial<Session>) =>
  ({
    id: `s${++n}`,
    role: "agent",
    archivedAt: null,
    workKey: "x",
    issue: null,
    pr: null,
    spec: null,
    createdAt: `2026-12-02T10:0${n}:00.000Z`,
    ...over,
  }) as unknown as Session;

describe("an issue's or task's place on Work", () => {
  const gh = fromIssue(issue);
  const jira = fromJira(task, true);

  it("keys GitHub issues and Jira tasks as their sessions do", () => {
    expect(gh).toMatchObject({ workKey: "issue:42", label: "#42", tags: ["feature"] });
    expect(jira).toMatchObject({ workKey: "jira:BILL-7", label: "BILL-7", mine: true });
    expect(jira.tags).toEqual(["Story", "High"]);
  });

  it("is not started without a session, and follows its newest session's spec and pull request", () => {
    expect(workStatus(gh, []).kind).toBe("not_started");
    const waiting = session({
      workKey: "issue:42",
      status: "running",
      spec: { state: "waiting" } as Session["spec"],
    });
    expect(workStatus(gh, [waiting]).kind).toBe("writing_spec");
    // An agent that stopped without handing its spec in isn't writing it.
    expect(workStatus(gh, [{ ...waiting, status: "idle" }]).kind).toBe("in_progress");
    const proposed = session({
      issue: { number: 42, url: issue.url },
      spec: { state: "proposed" } as Session["spec"],
    });
    expect(workStatus(gh, [waiting, proposed]).kind).toBe("spec_review");
    const pr = session({
      workKey: "issue:42",
      pr: { number: 5, url: "https://x/5", state: "open" },
    });
    expect(workStatus(gh, [pr]).kind).toBe("pr_open");
    // A spec waiting on you shows even when a newer session has opened its pull request.
    expect(workStatus(gh, [proposed, pr]).kind).toBe("spec_review");
    const merged = session({
      workKey: "jira:BILL-7",
      pr: { number: 6, url: "https://x/6", state: "merged" },
    });
    expect(workStatus(jira, [merged]).kind).toBe("merged");
    expect(workStatus(jira, [session({ workKey: "jira:BILL-7" })]).kind).toBe("in_progress");
  });

  it("shows every parallel agent's spec in turn, so approving one never hides the others", () => {
    const spec = (state: "proposed" | "approved") => ({ state }) as Session["spec"];
    const a = session({ workKey: "issue:42", spec: spec("proposed") });
    const b = session({ workKey: "issue:42", spec: spec("proposed") });
    const c = session({ workKey: "issue:42", spec: spec("proposed") });
    expect(workStatus(gh, [c, a, b])).toMatchObject({
      kind: "spec_review",
      session: a,
      waiting: 3,
    });
    // You approve a's: b's comes up next, and c's still waits.
    const aApproved = { ...a, spec: spec("approved") };
    expect(workStatus(gh, [aApproved, b, c])).toMatchObject({
      kind: "spec_review",
      session: b,
      waiting: 2,
    });
    const all = [aApproved, { ...b, spec: spec("approved") }, { ...c, spec: spec("approved") }];
    expect(workStatus(gh, all).kind).toBe("in_progress");
  });

  it("ignores archived sessions and other work, and shows the factory's stage first", () => {
    const archived = session({ workKey: "issue:42", archivedAt: "2026-12-02T11:00:00.000Z" });
    expect(workStatus(gh, [archived, session({ workKey: "issue:7" })]).kind).toBe("not_started");
    const item = {
      id: "f1",
      issue: { number: 42, url: issue.url },
      stage: "building",
    } as FactoryWorkItem;
    expect(workStatus(gh, [], [item])).toMatchObject({ kind: "factory", stage: "building" });
  });

  it("filters by what needs you, progress, assignment and search", () => {
    const review = { kind: "spec_review", session: session({}), waiting: 1 } as const;
    expect(workMatches(gh, review, "needs_me", "")).toBe(true);
    expect(workMatches(gh, { kind: "not_started" }, "needs_me", "")).toBe(false);
    expect(workMatches(gh, { kind: "not_started" }, "not_started", "")).toBe(true);
    expect(workMatches(gh, { kind: "not_started" }, "in_progress", "")).toBe(false);
    expect(workMatches(jira, { kind: "not_started" }, "mine", "")).toBe(true);
    expect(workMatches(gh, { kind: "not_started" }, "all", "invoices")).toBe(true);
    expect(workMatches(gh, { kind: "not_started" }, "all", "refund")).toBe(false);
  });
});
