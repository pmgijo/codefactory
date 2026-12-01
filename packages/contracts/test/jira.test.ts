import { describe, expect, it } from "vitest";
import {
  EventEnvelope,
  JiraLink,
  JiraTask,
  jiraKeyOf,
  jiraLinkJql,
  jiraPrTitle,
  jiraTaskUrl,
  jiraWorkKey,
  UpdateProjectRequest,
} from "../src";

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

describe("work on a Jira task", () => {
  it("is keyed jira:<KEY>, and the key is read back only from such a work key", () => {
    expect(jiraWorkKey("PAY-142")).toBe("jira:PAY-142");
    expect(jiraKeyOf("jira:PAY-142")).toBe("PAY-142");
    expect(jiraKeyOf("issue:142")).toBeNull();
    expect(jiraKeyOf("jira:not a key")).toBeNull();
    expect(jiraKeyOf(null)).toBeNull();
    expect(jiraTaskUrl("acme.atlassian.net", "PAY-142")).toBe(
      "https://acme.atlassian.net/browse/PAY-142",
    );
  });

  it("reads a task synced before descriptions were kept", () => {
    const old = {
      projectId: "p1",
      key: "PAY-1",
      summary: "s",
      status: "To Do",
      statusCategory: "todo",
      type: null,
      priority: null,
      assignee: null,
      reporter: null,
      labels: [],
      url: "https://acme.atlassian.net/browse/PAY-1",
      updatedAt: null,
    };
    expect(JiraTask.parse(old).description).toBeNull();
  });
});

describe("a pull request title for Jira work", () => {
  it("starts with the task's key, once, whatever the agent wrote", () => {
    expect(jiraPrTitle("Retry failed webhooks", "PAY-142")).toBe("PAY-142: Retry failed webhooks");
    for (const written of [
      "PAY-142: Retry failed webhooks",
      "pay-142 Retry failed webhooks",
      "[PAY-142] Retry failed webhooks",
      "PAY-142 - Retry failed webhooks",
      "  PAY-142:Retry failed webhooks ",
    ]) {
      expect(jiraPrTitle(written, "PAY-142")).toBe("PAY-142: Retry failed webhooks");
    }
    // Another task's key isn't this one's: it stays in the title.
    expect(jiraPrTitle("PAY-1420 fix", "PAY-142")).toBe("PAY-142: PAY-1420 fix");
    expect(jiraPrTitle("PAY-142", "PAY-142")).toBe("PAY-142: PAY-142");
    expect(jiraPrTitle("x".repeat(300), "PAY-142")).toHaveLength(256);
  });

  it("leaves the title of other work as it is", () => {
    expect(jiraPrTitle(" fix(web): a thing ", null)).toBe("fix(web): a thing");
  });
});
