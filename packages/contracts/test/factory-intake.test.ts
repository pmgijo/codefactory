import { describe, expect, it } from "vitest";
import {
  EventEnvelope,
  FactoryIntake,
  FactoryIntakeNote,
  FactoryItemSource,
  findingsSourceOf,
  Project,
  UpdateProjectRequest,
} from "../src";

describe("Automated Workflow intake", () => {
  it("takes one source, with batch defaults for findings", () => {
    expect(FactoryIntake.parse({ source: "sonar" })).toEqual({
      source: "sonar",
      minSeverity: "high",
      batchSize: 8,
    });
    expect(FactoryIntake.safeParse({}).success).toBe(false);
    expect(FactoryIntake.safeParse({ source: ["snyk", "sonar"] }).success).toBe(false);
    expect(FactoryIntake.safeParse({ source: "both" }).success).toBe(false);
    expect(FactoryIntake.safeParse({ source: "snyk", batchSize: 0 }).success).toBe(false);
    expect(FactoryIntake.safeParse({ source: "snyk", batchSize: 101 }).success).toBe(false);
    expect(
      UpdateProjectRequest.parse({ factoryIntake: { source: "wiz", minSeverity: "critical" } }),
    ).toEqual({ factoryIntake: { source: "wiz", minSeverity: "critical", batchSize: 8 } });
  });

  it("names the findings tool only for findings sources", () => {
    expect(findingsSourceOf("github")).toBeNull();
    expect(findingsSourceOf("jira")).toBeNull();
    expect(findingsSourceOf("snyk")).toBe("snyk");
    expect(findingsSourceOf("sonar")).toBe("sonar");
    expect(findingsSourceOf("wiz")).toBe("wiz");
    // Each findings tool is its own item source, so Snyk and Sonar work never share an item.
    for (const s of ["snyk", "sonar", "wiz"]) expect(FactoryItemSource.parse(s)).toBe(s);
  });

  it("round-trips the setting through a project event", () => {
    const project = Project.parse({
      id: "p1",
      kind: "local",
      name: "Local",
      slug: "local",
      path: "/repo",
      defaultBranch: null,
      defaultProvider: null,
      autonomy: null,
      timezone: null,
      createdAt: "2026-12-11T10:00:00.000Z",
      updatedAt: "2026-12-11T10:00:00.000Z",
      archivedAt: null,
      factoryIntake: { source: "snyk", minSeverity: "medium", batchSize: 5 },
    });
    expect(project.factoryIntake).toEqual({ source: "snyk", minSeverity: "medium", batchSize: 5 });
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

describe("findings intake note", () => {
  it("round-trips, and rejects a source that isn't a findings tool", () => {
    const note = {
      source: "snyk",
      took: false,
      text: "A Snyk batch is still waiting for an agent",
      at: "2026-12-12T10:00:00.000Z",
    };
    expect(FactoryIntakeNote.parse(JSON.parse(JSON.stringify(note)))).toEqual(note);
    expect(FactoryIntakeNote.safeParse({ ...note, source: "github" }).success).toBe(false);
  });
});
