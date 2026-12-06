import { describe, expect, it } from "vitest";
import {
  AutomationAction,
  pickFindings,
  SecretKey,
  type SecurityFinding,
  SecurityLink,
  SecurityReport,
  Settings,
  securityFindingLine,
  securityFixBrief,
  UpdateProjectRequest,
} from "../src";

const finding = (over: Partial<SecurityFinding>): SecurityFinding => ({
  source: "snyk",
  id: "i1",
  title: "Prototype Pollution",
  severity: "high",
  kind: "dependency",
  package: { name: "lodash", version: "4.17.15" },
  fix: "Upgrade to 4.17.21",
  refs: ["CVE-2020-8203", "SNYK-JS-LODASH-590103"],
  file: null,
  line: null,
  url: "https://security.snyk.io/vuln/SNYK-JS-LODASH-590103",
  where: "package.json",
  introducedAt: "2026-11-01T00:00:00.000Z",
  ...over,
});

describe("security issue sources", () => {
  it("keeps Snyk and Wiz off until they are set up, and their secrets in the keychain", () => {
    const settings = Settings.parse({});
    expect(settings.snyk).toEqual({ region: "us", orgId: "" });
    expect(settings.wiz).toEqual({
      apiUrl: "",
      authUrl: "https://auth.app.wiz.io/oauth/token",
      clientId: "",
    });
    expect(SecretKey.options).toEqual(expect.arrayContaining(["snyk.token", "wiz.clientSecret"]));
    expect(Settings.safeParse({ snyk: { orgId: "acme" } }).success).toBe(false);
    expect(Settings.safeParse({ wiz: { apiUrl: "http://api.wiz.io/graphql" } }).success).toBe(
      false,
    );
    expect(
      Settings.parse({ wiz: { apiUrl: "https://api.us17.app.wiz.io/graphql/" } }).wiz.apiUrl,
    ).toBe("https://api.us17.app.wiz.io/graphql");
  });

  it("round-trips a project's link, and unlinks with null", () => {
    const link = SecurityLink.parse({
      snyk: { targets: [{ id: "3f9c0a52-6a7e-4d2b-9a43-0f8e6c1d2b7a", name: "acme/api" }] },
      wiz: { repository: "acme/api" },
    });
    expect(link.wiz?.projectId).toBe("");
    expect(SecurityLink.parse(JSON.parse(JSON.stringify(link)))).toEqual(link);
    expect(UpdateProjectRequest.parse({ security: null }).security).toBeNull();
    expect(SecurityLink.safeParse({ wiz: { repository: "api" } }).success).toBe(false);
    expect(SecurityLink.safeParse({ snyk: { targets: [] } }).success).toBe(false);
  });

  it("round-trips a report", () => {
    const report = SecurityReport.parse({
      fetchedAt: "2026-12-06T10:00:00.000Z",
      sources: [
        { source: "snyk", state: "ok", error: null, findings: [finding({})], total: 1 },
        { source: "wiz", state: "unlinked", error: null, findings: [], total: 0 },
      ],
    });
    expect(SecurityReport.parse(JSON.parse(JSON.stringify(report)))).toEqual(report);
  });

  it("parses the fix automation action with its defaults", () => {
    const action = AutomationAction.parse({ type: "fix_security_issues" });
    expect(action).toEqual({
      type: "fix_security_issues",
      sources: [],
      minSeverity: "high",
      maxFindings: 10,
    });
    expect(
      AutomationAction.safeParse({ type: "fix_security_issues", maxFindings: 99 }).success,
    ).toBe(false);
  });

  it("picks the most severe findings at or above the threshold", () => {
    const picked = pickFindings(
      [
        finding({ id: "m", severity: "medium" }),
        finding({ id: "h", severity: "high" }),
        finding({ id: "c", severity: "critical" }),
        finding({ id: "h2", severity: "high" }),
      ],
      "high",
      2,
    );
    expect(picked.map((f) => f.id)).toEqual(["c", "h"]);
  });

  it("writes each finding for the agent, and a brief that says how to fix them", () => {
    expect(securityFindingLine(finding({}))).toBe(
      "[high] Snyk dependency lodash@4.17.15: Prototype Pollution (CVE-2020-8203, SNYK-JS-LODASH-590103) fix: Upgrade to 4.17.21",
    );
    expect(
      securityFindingLine(
        finding({
          source: "wiz",
          kind: "code",
          package: null,
          fix: null,
          refs: ["CWE-22"],
          title: "Path Traversal",
          file: "src/files.ts",
          line: 33,
        }),
      ),
    ).toBe("[high] Wiz code: Path Traversal at src/files.ts:33 (CWE-22)");
    const brief = securityFixBrief([finding({})], { instructions: "Use pnpm." });
    expect(brief).toContain("Fix this security issue");
    expect(brief).toContain("- [high] Snyk dependency lodash@4.17.15");
    expect(brief.endsWith("Use pnpm.")).toBe(true);
  });
});
