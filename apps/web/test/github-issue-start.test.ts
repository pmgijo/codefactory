import { beforeEach, describe, expect, it } from "vitest";
import { ISSUE_BODY_MAX, issuePrompt, issueRef } from "@/components/github/issue-start";
import { getNewSessionDraft, useNewSessionStore } from "@/stores/new-session";

const issue = {
  number: 42,
  title: "Export invoices as CSV",
  url: "https://github.com/acme/billing/issues/42",
  labels: ["feature", "billing"],
  body: "Customers want a CSV of their invoices.",
};

describe("a session started from a GitHub issue", () => {
  it("opens with the issue's title, number, link, labels and body", () => {
    const text = issuePrompt(issue);
    expect(text.split("\n")[0]).toBe("GitHub issue #42: Export invoices as CSV");
    expect(text).toContain(issue.url);
    expect(text).toContain("Labels: feature, billing");
    expect(text).toContain("What the issue says:\nCustomers want a CSV of their invoices.");
    expect(text).toContain("gh issue view 42");
  });

  it("leaves out labels and body the issue doesn't have, and trims a long body", () => {
    const bare = issuePrompt({ ...issue, labels: [], body: null });
    expect(bare).not.toContain("Labels:");
    expect(bare).not.toContain("What the issue says:");

    const long = issuePrompt({ ...issue, body: "x".repeat(ISSUE_BODY_MAX + 500) });
    expect(long).toContain(`${"x".repeat(ISSUE_BODY_MAX)}\n[…]`);
    expect(long).not.toContain("x".repeat(ISSUE_BODY_MAX + 1));
  });

  it("links the issue by number, link and title", () => {
    expect(issueRef(issue)).toEqual({ number: 42, url: issue.url, title: issue.title });
  });
});

describe("the New session draft's issue", () => {
  beforeEach(() => useNewSessionStore.getState().reset("p1"));

  it("is set, replaced and dropped without touching the rest of the draft", () => {
    const store = useNewSessionStore.getState();
    store.setWorkKey("p1", "issue:42");
    store.setIssue("p1", issueRef(issue));
    expect(getNewSessionDraft(useNewSessionStore.getState(), "p1")).toMatchObject({
      workKey: "issue:42",
      issue: { number: 42 },
    });

    store.setIssue("p1", { ...issueRef(issue), number: 7 });
    expect(getNewSessionDraft(useNewSessionStore.getState(), "p1").issue?.number).toBe(7);

    store.setIssue("p1", null);
    const draft = getNewSessionDraft(useNewSessionStore.getState(), "p1");
    expect(draft.issue).toBeUndefined();
    expect(draft.workKey).toBe("issue:42");
  });

  it("is forgotten with the draft once its session starts", () => {
    useNewSessionStore.getState().setIssue("p1", issueRef(issue));
    useNewSessionStore.getState().reset("p1");
    expect(getNewSessionDraft(useNewSessionStore.getState(), "p1").issue).toBeUndefined();
  });
});
