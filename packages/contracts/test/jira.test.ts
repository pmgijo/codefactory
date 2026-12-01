import { describe, expect, it } from "vitest";
import { EventEnvelope, JiraLink, JiraTask, jiraLinkJql, UpdateProjectRequest } from "../src";

/** Jira as a project's issue source (`docs/jira-issue-source.md`): the link, a task, the event. */

describe("a project's Jira link", () => {
  it("normalises the site and key, and refuses what isn't one", () => {
    expect(JiraLink.parse({ site: " ACME.atlassian.net ", projectKey: "pay" })).toEqual({
      site: "acme.atlassian.net",
      projectKey: "PAY",
      jql: null,
    });
    expect(
      JiraLink.safeParse({ site: "https://acme.atlassian.net", projectKey: "PAY" }).success,
    ).toBe(false);
    expect(JiraLink.safeParse({ site: "acme.atlassian.net", projectKey: "1X" }).success).toBe(
      false,
    );
    expect(UpdateProjectRequest.parse({ jira: null })).toEqual({ jira: null });
  });

  it("reads the project's open tasks, narrowed by its own JQL", () => {
    expect(jiraLinkJql({ projectKey: "PAY", jql: null })).toBe(
      'project = "PAY" AND statusCategory != Done ORDER BY updated DESC',
    );
    expect(jiraLinkJql({ projectKey: "PAY", jql: "assignee = currentUser()" })).toBe(
      'project = "PAY" AND statusCategory != Done AND (assignee = currentUser()) ORDER BY updated DESC',
    );
  });

  it("round-trips a sync event", () => {
    const task = JiraTask.parse({
      projectId: "p1",
      key: "PAY-142",
      summary: "Retry failed webhooks",
      status: "To Do",
      statusCategory: "todo",
      type: "Story",
      priority: null,
      assignee: null,
      reporter: "Grace Hopper",
      labels: ["codefactory"],
      url: "https://acme.atlassian.net/browse/PAY-142",
      updatedAt: "2026-12-01T09:00:00.000Z",
    });
    const event = {
      seq: 1,
      ts: "2026-12-01T09:00:00.000Z",
      type: "jira.tasks.synced",
      sessionId: null,
      payload: { projectId: "p1", tasks: [task], removed: ["PAY-7"] },
    };
    expect(EventEnvelope.parse(JSON.parse(JSON.stringify(event)))).toEqual(event);
  });
});
