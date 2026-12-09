import { describe, expect, it } from "vitest";
import { AutomationIntake, EventEnvelope, Project, UpdateProjectRequest } from "../src";

describe("automation issue intake", () => {
  it("preserves old defaults and validates settings", () => {
    expect(AutomationIntake.parse({})).toEqual({
      source: "both",
      githubLabel: null,
      jiraLabel: "codefactory",
    });
    expect(AutomationIntake.safeParse({ jiraLabel: " " }).success).toBe(false);
    expect(AutomationIntake.safeParse({ source: "other" }).success).toBe(false);
    expect(
      UpdateProjectRequest.parse({ automationIntake: { source: "jira", jiraLabel: " ready " } }),
    ).toEqual({ automationIntake: { source: "jira", githubLabel: null, jiraLabel: "ready" } });
  });

  it("round-trips the setting through a project event", () => {
    const project = Project.parse({
      id: "p1",
      kind: "local",
      name: "Local",
      slug: "local",
      path: "C:\\repo",
      defaultBranch: null,
      defaultProvider: null,
      autonomy: null,
      timezone: null,
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
      archivedAt: null,
      automationIntake: { source: "github", githubLabel: "ready", jiraLabel: "build" },
    });
    const event = {
      seq: 1,
      ts: project.updatedAt,
      type: "project.updated",
      sessionId: null,
      payload: { project },
    };
    expect(EventEnvelope.parse(JSON.parse(JSON.stringify(event)))).toEqual(event);
  });
});
