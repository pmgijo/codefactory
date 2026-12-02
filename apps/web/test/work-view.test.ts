import type { GithubIssue, JiraTask } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { fromIssue, fromJira } from "@/lib/work-items";
import {
  activeFilters,
  applyView,
  DEFAULT_VIEW,
  facetCounts,
  ME,
  UNASSIGNED,
} from "@/lib/work-view";

const issue = (n: number, over: Partial<GithubIssue> = {}) =>
  fromIssue({
    number: n,
    title: `Issue ${n}`,
    url: `https://github.com/a/b/issues/${n}`,
    labels: [],
    author: "dana",
    comments: 0,
    createdAt: `2026-11-0${n}T10:00:00.000Z`,
    updatedAt: `2026-12-0${n}T10:00:00.000Z`,
    sessionIds: [],
    ...over,
  } as unknown as GithubIssue);

const task = (key: string, over: Partial<JiraTask> = {}) =>
  fromJira(
    {
      key,
      summary: key,
      url: `https://acme.atlassian.net/browse/${key}`,
      status: "To Do",
      statusCategory: "todo",
      type: "Story",
      priority: "Medium",
      assignee: null,
      assigneeId: null,
      updatedAt: null,
      ...over,
    } as unknown as JiraTask,
    false,
  );

const keys = (items: { label: string }[]) => items.map((i) => i.label);

describe("sorting a Work column", () => {
  const gh = [issue(1, { comments: 5 }), issue(3, { comments: 1 }), issue(2, { comments: 9 })];
  it("sorts GitHub issues by update (default), age, comments and number", () => {
    expect(keys(applyView("github", gh, DEFAULT_VIEW, null))).toEqual(["#3", "#2", "#1"]);
    expect(keys(applyView("github", gh, { sort: "oldest", filters: {} }, null))).toEqual([
      "#1",
      "#2",
      "#3",
    ]);
    expect(keys(applyView("github", gh, { sort: "comments", filters: {} }, null))).toEqual([
      "#2",
      "#1",
      "#3",
    ]);
    expect(keys(applyView("github", gh, { sort: "number", filters: {} }, null))).toEqual([
      "#3",
      "#2",
      "#1",
    ]);
  });

  it("sorts Jira tasks by priority, status and key", () => {
    const tasks = [
      task("BILL-10", { priority: "Low", statusCategory: "done", status: "Done" }),
      task("BILL-2", { priority: "Highest", statusCategory: "in_progress", status: "In Progress" }),
      task("BILL-9", { priority: "High" }),
    ];
    expect(keys(applyView("jira", tasks, { sort: "priority", filters: {} }, null))).toEqual([
      "BILL-2",
      "BILL-9",
      "BILL-10",
    ]);
    expect(keys(applyView("jira", tasks, { sort: "status", filters: {} }, null))).toEqual([
      "BILL-9",
      "BILL-2",
      "BILL-10",
    ]);
    expect(keys(applyView("jira", tasks, { sort: "key", filters: {} }, null))).toEqual([
      "BILL-2",
      "BILL-9",
      "BILL-10",
    ]);
  });
});

describe("filtering a Work column", () => {
  it("offers only values the items have, with counts, and keeps items with any chosen value", () => {
    const gh = [
      issue(1, { labels: ["bug", "ui"] }),
      issue(2, { labels: ["bug"] }),
      issue(3, { labels: ["docs"], author: "lee" }),
    ];
    const labels = facetCounts("github", gh, null).find((f) => f.facet.id === "label");
    expect(labels?.values).toEqual([
      { value: "bug", count: 2 },
      { value: "docs", count: 1 },
      { value: "ui", count: 1 },
    ]);
    const view = { sort: "number", filters: { label: ["ui", "docs"] } };
    expect(keys(applyView("github", gh, view, null))).toEqual(["#3", "#1"]);
    expect(activeFilters(view)).toBe(2);
    // Facets combine: a label and an author must both match.
    expect(
      keys(
        applyView(
          "github",
          gh,
          { sort: "number", filters: { label: ["bug"], author: ["lee"] } },
          null,
        ),
      ),
    ).toEqual([]);
  });

  it("names Jira assignees as Me and Unassigned where they are", () => {
    const tasks = [
      task("BILL-1", { assignee: "Gijo", assigneeId: "me-id" }),
      task("BILL-2"),
      task("BILL-3", { assignee: "Ana", assigneeId: "ana-id" }),
    ];
    const assignees = facetCounts("jira", tasks, "me-id").find((f) => f.facet.id === "assignee");
    expect(assignees?.values.map((v) => v.value).sort()).toEqual(["Ana", ME, UNASSIGNED].sort());
    expect(
      keys(
        applyView("jira", tasks, { sort: "key", filters: { assignee: [ME, UNASSIGNED] } }, "me-id"),
      ),
    ).toEqual(["BILL-1", "BILL-2"]);
  });
});
