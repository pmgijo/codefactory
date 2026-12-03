import { describe, expect, it } from "vitest";
import {
  isSonarCheck,
  isSonarCloud,
  SecretKey,
  Settings,
  SonarLink,
  type SonarReport,
  SonarReport as SonarReportSchema,
  SonarSettings,
  sonarReportText,
  UpdateProjectRequest,
} from "../src";

const report: SonarReport = {
  pullRequest: 42,
  branch: null,
  fetchedAt: "2026-12-03T01:00:00.000Z",
  projects: [
    {
      key: "acme_offer-api",
      path: "apps/offer-api",
      gate: "ERROR",
      conditions: [
        {
          metric: "new_coverage",
          status: "ERROR",
          comparator: "LT",
          threshold: "80",
          actual: "61.5",
        },
      ],
      issues: [
        {
          key: "AX1",
          rule: "typescript:S1854",
          severity: "MAJOR",
          type: "CODE_SMELL",
          message: 'Remove this useless assignment to variable "x".',
          file: "apps/offer-api/src/offer.ts",
          line: 12,
        },
      ],
      issuesTotal: 3,
      hotspots: [],
      hotspotsTotal: 0,
      url: "https://sonar.acme.com/dashboard?id=acme_offer-api&pullRequest=42",
      error: null,
    },
    {
      key: "acme_web",
      path: "apps/web",
      gate: "OK",
      conditions: [],
      issues: [],
      issuesTotal: 0,
      hotspots: [],
      hotspotsTotal: 0,
      url: "https://sonar.acme.com/dashboard?id=acme_web&pullRequest=42",
      error: null,
    },
  ],
};

describe("Sonar contracts", () => {
  it("settings default to off and trim the address", () => {
    expect(Settings.parse({}).sonar).toEqual({ url: "", organization: "" });
    expect(SonarSettings.parse({ url: "https://sonar.acme.com/" }).url).toBe(
      "https://sonar.acme.com",
    );
    expect(SonarSettings.safeParse({ url: "sonar.acme.com" }).success).toBe(false);
    expect(isSonarCloud("https://sonarcloud.io/")).toBe(true);
    expect(isSonarCloud("https://sonar.acme.com")).toBe(false);
    expect(SecretKey.options).toContain("sonar.token");
  });

  it("a link round-trips on a project and in an update, and keeps folders inside the repo", () => {
    const link = SonarLink.parse({
      keys: [{ path: "./apps/offer-api/", key: "acme_offer-api" }, { key: "com.acme:web" }],
    });
    expect(link).toEqual({
      keys: [
        { path: "apps/offer-api", key: "acme_offer-api" },
        { path: "", key: "com.acme:web" },
      ],
      checkName: "",
      analysis: "pullRequest",
    });
    expect(SonarLink.parse(JSON.parse(JSON.stringify(link)))).toEqual(link);
    expect(UpdateProjectRequest.parse({ sonar: link }).sonar).toEqual(link);
    expect(UpdateProjectRequest.parse({ sonar: null }).sonar).toBeNull();
    expect(SonarLink.safeParse({ keys: [{ path: "../other", key: "x" }] }).success).toBe(false);
    expect(SonarLink.safeParse({ keys: [{ key: "has space" }] }).success).toBe(false);
    expect(SonarLink.safeParse({ keys: [] }).success).toBe(false);
  });

  it("finds the Sonar check by its name, or any check that says sonar", () => {
    expect(isSonarCheck({ checkName: "" }, "SonarQube Code Analysis")).toBe(true);
    expect(isSonarCheck({ checkName: "" }, "build")).toBe(false);
    expect(isSonarCheck({ checkName: "Quality Gate" }, "ci / quality gate")).toBe(true);
  });

  it("a report round-trips and reads as text for the agent, failing projects only", () => {
    expect(SonarReportSchema.parse(JSON.parse(JSON.stringify(report)))).toEqual(report);
    const text = sonarReportText(report) ?? "";
    expect(text).toContain("acme_offer-api (apps/offer-api/): quality gate ERROR");
    expect(text).toContain("new_coverage: 61.5, threshold LT 80");
    expect(text).toContain("apps/offer-api/src/offer.ts:12 typescript:S1854 [MAJOR]");
    expect(text).toContain("…and 2 more issues");
    expect(text).not.toContain("acme_web");
    expect(sonarReportText({ ...report, projects: report.projects.slice(1) })).toBeNull();
    expect((sonarReportText(report, 100) ?? "").length).toBeLessThanOrEqual(100);
  });
});
