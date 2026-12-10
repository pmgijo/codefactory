import type { SecurityFinding, SecurityReport, SonarProjectReport } from "@codefactory/contracts";
import { Octokit } from "@octokit/rest";
import { describe, expect, it } from "vitest";
import { securityIssuesText } from "../src/mcp/tools/security/security-issues";
import { sonarReportForAgent } from "../src/mcp/tools/security/sonar-report";
import {
  type CheckFindingsReport,
  checkFindingsText,
  readCheckFindings,
} from "../src/services/github/check-findings";
import type { GithubClient } from "../src/services/github/client";

const finding = (over: Partial<SecurityFinding>): SecurityFinding => ({
  source: "sonar",
  id: "x",
  title: "Refactor this",
  severity: "medium",
  kind: "code",
  package: null,
  fix: null,
  refs: [],
  file: null,
  line: null,
  url: null,
  where: null,
  introducedAt: null,
  ...over,
});

const report: SecurityReport = {
  fetchedAt: "2026-12-09T00:00:00.000Z",
  sources: [
    {
      source: "snyk",
      state: "ok",
      error: null,
      total: 2,
      findings: [
        finding({
          source: "snyk",
          id: "s1",
          title: "Prototype Pollution",
          severity: "high",
          kind: "dependency",
          package: { name: "lodash", version: "4.17.15" },
          where: "apps/web/package.json",
          fix: "Upgrade lodash to 4.17.21",
        }),
        finding({ source: "snyk", id: "s2", severity: "low", where: "apps/api/package.json" }),
      ],
    },
    { source: "wiz", state: "unconfigured", error: null, total: 0, findings: [] },
    {
      source: "sonar",
      state: "ok",
      error: "Sonar has more issues than CodeFactory reads at once",
      total: 4971,
      findings: [
        finding({ id: "q1", severity: "critical", file: "apps/web/src/a.ts", line: 3 }),
        finding({ id: "q2", severity: "high", file: "apps/web-admin/src/b.ts", line: 9 }),
      ],
    },
  ],
};

describe("list_security_issues text", () => {
  it("keeps findings in the given folders, by file or by where the source found them", () => {
    const text = securityIssuesText(report, { paths: ["./apps/web/"], limit: 50 });
    expect(text).toContain("- Snyk: 2 open");
    expect(text).toContain("Wiz: not set up");
    expect(text).toContain("2 issues match:");
    expect(text).toContain("lodash@4.17.15");
    expect(text).toContain("apps/web/src/a.ts:3");
    // A sibling folder with the same prefix isn't inside apps/web.
    expect(text).not.toContain("apps/web-admin");
    expect(text).toContain("more issues than CodeFactory reads at once");
  });

  it("filters by source and severity, most severe first, up to the limit", () => {
    const text = securityIssuesText(report, {
      sources: ["snyk", "sonar"],
      minSeverity: "high",
      limit: 2,
    });
    expect(text).toContain("3 issues match, showing the 2 most severe:");
    expect(text.indexOf("[critical]")).toBeLessThan(text.indexOf("[high]"));
    expect(text).not.toContain("[low]");
    expect(securityIssuesText(report, { sources: ["wiz"], limit: 5 })).toContain(
      "No open issues match.",
    );
  });

  it("keeps only issues in a pull request's changed files, manifests included", () => {
    const text = securityIssuesText(report, {
      pr: { number: 12, files: ["apps/web/package.json", "apps/web-admin/src/b.ts"] },
      limit: 50,
    });
    expect(text).toContain("pull request #12");
    expect(text).toContain("2 issues match:");
    expect(text).toContain("lodash");
    expect(text).toContain("apps/web-admin/src/b.ts:9");
    expect(text).not.toContain("apps/web/src/a.ts");
  });
});

describe("get_snyk_pr_report text", () => {
  const base: CheckFindingsReport = {
    number: 12,
    headSha: "20933c727abcdef",
    checkRuns: [],
    statuses: [],
    alerts: [],
    alertsError: null,
  };

  it("says when Snyk reported nothing on the commit", () => {
    expect(checkFindingsText(base, "Snyk")).toContain("No Snyk check run");
  });

  it("lists check runs with annotations, statuses and code scanning alerts", () => {
    const text = checkFindingsText(
      {
        ...base,
        checkRuns: [
          {
            name: "code/snyk (acme)",
            status: "completed",
            conclusion: "failure",
            url: "https://github.com/acme/web/runs/1",
            title: "2 new issues",
            summary: "1 high, 1 medium",
            text: null,
            annotations: [
              {
                severity: "failure",
                title: "Path Traversal",
                message: "Unsanitized input flows into fs.readFile",
                file: "apps/api/src/files.ts",
                line: 40,
                rule: null,
                url: null,
              },
            ],
            annotationsTotal: 3,
          },
        ],
        statuses: [
          {
            context: "security/snyk (acme)",
            state: "success",
            description: "No new issues",
            url: null,
          },
        ],
        alerts: [
          {
            severity: "high",
            title: "SQL Injection",
            message: "query built from input",
            file: "apps/api/src/db.ts",
            line: 7,
            rule: "javascript/Sqli",
            url: "https://github.com/acme/web/security/code-scanning/5",
          },
        ],
      },
      "Snyk",
    );
    expect(text).toContain('Check run "code/snyk (acme)": failure');
    expect(text).toContain("apps/api/src/files.ts:40 [failure]: Path Traversal: Unsanitized");
    expect(text).toContain("…and 2 more annotations");
    expect(text).toContain('Status "security/snyk (acme)": success: No new issues');
    expect(text).toContain("apps/api/src/db.ts:7 javascript/Sqli [high]: SQL Injection");
    expect(text).not.toContain("no file-level details");
  });

  it("points to the link when a failing check gives no file-level details", () => {
    const text = checkFindingsText(
      {
        ...base,
        statuses: [
          {
            context: "security/snyk (acme)",
            state: "failure",
            description: "1 new high severity issue",
            url: "https://app.snyk.io/org/acme/pr-checks/1",
          },
        ],
      },
      "Snyk",
    );
    expect(text).toContain("no file-level details");
  });

  it("reads Snyk's check runs, statuses and PR alerts from GitHub, and survives no code scanning", async () => {
    const seen: string[] = [];
    let current = "";
    const json = (body: unknown, status = 200) => {
      const res = new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
      // Octokit's paginator reads the response's URL, which a constructed Response leaves empty.
      Object.defineProperty(res, "url", { value: current });
      return res;
    };
    const fetch = async (input: string | URL | Request) => {
      current = typeof input === "string" ? input : ((input as Request).url ?? String(input));
      const url = new URL(current);
      const path = url.pathname.replace("/repos/acme/web", "");
      seen.push(`${path}${url.search}`);
      if (path === "/pulls/12") return json({ head: { sha: "abc123" } });
      if (path === "/commits/abc123/check-runs") {
        return json({
          total_count: 2,
          check_runs: [
            {
              id: 1,
              name: "code/snyk (acme)",
              status: "completed",
              conclusion: "failure",
              html_url: "https://github.com/acme/web/runs/1",
              app: { slug: "snyk", name: "Snyk" },
              output: { title: "1 issue", summary: "1 high", text: null, annotations_count: 1 },
            },
            {
              id: 2,
              name: "build",
              status: "completed",
              conclusion: "success",
              app: { slug: "github-actions", name: "GitHub Actions" },
              output: { title: null, summary: null, text: null, annotations_count: 4 },
            },
          ],
        });
      }
      if (path === "/check-runs/1/annotations") {
        return json([
          {
            path: "src/a.ts",
            start_line: 3,
            annotation_level: "failure",
            title: "XSS",
            message: "unescaped",
            blob_href: "",
          },
        ]);
      }
      if (path === "/commits/abc123/status") {
        return json({
          statuses: [
            { context: "security/snyk (acme)", state: "failure", description: "1 new issue" },
            { context: "ci/lint", state: "success", description: null },
          ],
        });
      }
      if (path === "/code-scanning/alerts") return json({ message: "no analysis found" }, 404);
      return json({ message: "not found" }, 404);
    };
    const client = {
      run: <T>(fn: (o: Octokit) => Promise<T>) =>
        fn(new Octokit({ request: { fetch, retries: 0 } })),
    } as unknown as GithubClient;
    const report = await readCheckFindings(
      client,
      { owner: "acme", repo: "web", remoteUrl: "", defaultBranch: "main" },
      12,
      (n) => /snyk/i.test(n),
    );
    expect(report.headSha).toBe("abc123");
    expect(report.checkRuns.map((r) => r.name)).toEqual(["code/snyk (acme)"]);
    expect(report.checkRuns[0]?.annotations[0]).toMatchObject({ file: "src/a.ts", line: 3 });
    expect(report.statuses.map((s) => s.context)).toEqual(["security/snyk (acme)"]);
    expect(report.alerts).toBeNull();
    expect(report.alertsError).toBeTruthy();
    // Only the matching run's annotations are read, and alerts are asked for the PR's merge ref.
    expect(seen).not.toContain("/check-runs/2/annotations?per_page=100");
    expect(
      seen.some(
        (s) => s.startsWith("/code-scanning/alerts?") && s.includes("refs%2Fpull%2F12%2Fmerge"),
      ),
    ).toBe(true);
  });
});

const sonarProject = (over: Partial<SonarProjectReport>): SonarProjectReport => ({
  key: "acme_web",
  path: "apps/web",
  gate: "OK",
  conditions: [],
  issues: [],
  issuesTotal: 0,
  hotspots: [],
  hotspotsTotal: 0,
  url: "https://sonar.acme.com/dashboard?id=acme_web",
  error: null,
  ...over,
});

describe("get_sonar_report text", () => {
  const base = { pullRequest: 7, branch: null, fetchedAt: "2026-12-09T00:00:00.000Z" };

  it("says when there is no analysis yet or nothing to fix", () => {
    expect(sonarReportForAgent({ ...base, projects: [] }, 7)).toContain("no analysis");
    expect(sonarReportForAgent({ ...base, projects: [sonarProject({})] }, 7)).toContain(
      "no failing quality gate",
    );
  });

  it("lists a failing gate's conditions and issues, and projects it couldn't read", () => {
    const text = sonarReportForAgent(
      {
        ...base,
        projects: [
          sonarProject({
            gate: "ERROR",
            conditions: [
              {
                metric: "new_sqale_debt_ratio",
                status: "ERROR",
                comparator: "GT",
                threshold: "5",
                actual: "10",
              },
            ],
            issues: [
              {
                key: "i1",
                rule: "typescript:S3358",
                severity: "MAJOR",
                type: "CODE_SMELL",
                message: "Extract this nested ternary",
                file: "apps/web/src/a.tsx",
                line: 12,
              },
            ],
            issuesTotal: 1,
          }),
          sonarProject({ key: "acme_api", path: "apps/api", gate: null, error: "Sonar: 500" }),
        ],
      },
      7,
    );
    expect(text).toContain("pull request #7");
    expect(text).toContain("new_sqale_debt_ratio: 10");
    expect(text).toContain("apps/web/src/a.tsx:12 typescript:S3358 [MAJOR]");
    expect(text).toContain("acme_api (apps/api/) couldn't be read: Sonar: 500");
  });
});
