import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Project,
  SecurityFindingClaim,
  SecurityFindingRef,
  StartSessionRequest,
} from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/client";
import { MemorySecretStore } from "../src/services/secrets";
import type { FetchLike } from "../src/services/security/http";
import { SecurityService } from "../src/services/security/service";
import { snykFinding, snykUrl } from "../src/services/security/snyk";
import { sonarFinding, sonarFindings, sonarSeverity } from "../src/services/security/sonar";
import { DbSecurityReportStore, type SecurityReportStore } from "../src/services/security/store";
import {
  forgetWizTokens,
  wizCodeFinding,
  wizFilters,
  wizLibraryFinding,
} from "../src/services/security/wiz";

const ORG = "3f9c0a52-6a7e-4d2b-9a43-0f8e6c1d2b7a";
const TARGET = "0d2c1b4e-1111-4a2b-9c3d-222233334444";
const project = { id: "pr-1", name: "package.json", type: "npm", targetFile: "package.json" };

const snykIssue = (over: Record<string, unknown> = {}) => ({
  id: "issue-1",
  type: "issue",
  attributes: {
    title: "Prototype Pollution",
    type: "package_vulnerability",
    effective_severity_level: "high",
    status: "open",
    ignored: false,
    created_at: "2026-11-01T00:00:00Z",
    problems: [
      { id: "SNYK-JS-LODASH-590103", source: "SNYK", type: "vulnerability" },
      { id: "CVE-2020-8203", source: "NVD", type: "vulnerability" },
    ],
    coordinates: [
      {
        remedies: [{ type: "indeterminate", description: "Upgrade lodash to 4.17.21" }],
        representations: [{ dependency: { package_name: "lodash", package_version: "4.17.15" } }],
      },
    ],
    ...over,
  },
});

describe("Snyk issues", () => {
  it("reads a dependency issue: package, fix, advisory link", () => {
    expect(snykFinding(snykIssue(), project)).toEqual({
      source: "snyk",
      id: "issue-1",
      title: "Prototype Pollution",
      severity: "high",
      kind: "dependency",
      package: { name: "lodash", version: "4.17.15" },
      fix: "Upgrade lodash to 4.17.21",
      refs: ["SNYK-JS-LODASH-590103", "CVE-2020-8203"],
      file: null,
      line: null,
      url: "https://security.snyk.io/vuln/SNYK-JS-LODASH-590103",
      where: "package.json",
      introducedAt: "2026-11-01T00:00:00Z",
    });
  });

  it("reads a code issue's file and line, and leaves out ignored and resolved ones", () => {
    const code = snykFinding(
      snykIssue({
        type: "code",
        problems: [{ id: "javascript/PT", source: "SNYK", type: "rule" }],
        coordinates: [
          {
            representations: [
              { sourceLocation: { file: "src/files.ts", region: { start: { line: 33 } } } },
            ],
          },
        ],
      }),
      project,
    );
    expect(code).toMatchObject({ kind: "code", file: "src/files.ts", line: 33, package: null });
    expect(snykFinding(snykIssue({ ignored: true }), project)).toBeNull();
    expect(snykFinding(snykIssue({ status: "resolved" }), project)).toBeNull();
  });

  it("builds addresses per region and follows next links only on the same host", () => {
    expect(snykUrl("eu", "/self")).toBe("https://api.eu.snyk.io/rest/self?version=2024-10-15");
    expect(snykUrl("us", "/rest/orgs/o/issues?starting_after=x&version=2024-10-15")).toBe(
      "https://api.snyk.io/rest/orgs/o/issues?starting_after=x&version=2024-10-15",
    );
    expect(() => snykUrl("us", "https://evil.example/rest/self")).toThrow(/another host/);
  });
});

describe("Wiz findings", () => {
  const library = {
    id: "w1",
    name: "CVE-2021-23337",
    detailedName: "lodash",
    version: "4.17.15",
    fixedVersion: "4.17.21",
    severity: "CRITICAL",
    status: "OPEN",
    locationPath: "package-lock.json",
    portalUrl: "https://app.wiz.io/findings/w1",
    firstDetectedAt: "2026-11-02T00:00:00Z",
    vulnerableAsset: { id: "a1", name: "acme/api/main", repositoryName: "acme/api" },
  };

  it("reads a vulnerable library of the repository, and skips other repositories'", () => {
    expect(wizLibraryFinding(library, "Acme/API")).toMatchObject({
      source: "wiz",
      severity: "critical",
      kind: "dependency",
      title: "CVE-2021-23337 in lodash",
      package: { name: "lodash", version: "4.17.15" },
      fix: "Upgrade to 4.17.21",
      file: "package-lock.json",
      url: "https://app.wiz.io/findings/w1",
    });
    expect(
      wizLibraryFinding(
        {
          ...library,
          vulnerableAsset: { name: "acme/api-gateway/main", repositoryName: "acme/api-gateway" },
        },
        "acme/api",
      ),
    ).toBeNull();
  });

  it("reads a code weakness by its branch, with file, line and CWE", () => {
    const node = {
      id: "s1",
      name: "Hardcoded Secret",
      severity: "HIGH",
      filePath: "src/crypto.ts",
      startLine: 121,
      resource: { name: "acme/api/develop", type: "REPOSITORY_BRANCH" },
      weaknesses: [{ id: "CWE-547" }],
    };
    expect(wizCodeFinding(node, "acme/api")).toMatchObject({
      kind: "secret",
      file: "src/crypto.ts",
      line: 121,
      refs: ["CWE-547"],
    });
    expect(
      wizCodeFinding({ ...node, resource: { name: "acme/apix/main" } }, "acme/api"),
    ).toBeNull();
  });

  it("filters by Wiz project in each filter type's own spelling", () => {
    const { library: l, code } = wizFilters("p-1");
    expect(l).toMatchObject({ status: ["OPEN"], projectIdV2: { equals: ["p-1"] } });
    expect(code).toMatchObject({ status: { equals: ["OPEN"] }, projectId: ["p-1"] });
    expect(wizFilters("").library).not.toHaveProperty("projectIdV2");
  });
});

describe("Sonar issues", () => {
  const link = { key: "acme_api", path: "services/api" };
  it("reads an issue on the main branch with its file from the repository root", () => {
    const issue = {
      key: "AX-1",
      rule: "typescript:S2068",
      severity: "BLOCKER",
      type: "VULNERABILITY",
      message: "Remove this hard-coded password.",
      component: "acme_api:src/db.ts",
      textRange: { startLine: 12 },
      creationDate: "2026-11-03T00:00:00+0000",
    };
    expect(sonarFinding(issue, link, "https://sonar.acme.com")).toEqual({
      source: "sonar",
      id: "AX-1",
      title: "Remove this hard-coded password.",
      severity: "critical",
      kind: "code",
      package: null,
      fix: null,
      refs: ["typescript:S2068", "vulnerability"],
      file: "services/api/src/db.ts",
      line: 12,
      url: "https://sonar.acme.com/project/issues?id=acme_api&open=AX-1",
      where: "acme_api (services/api)",
      introducedAt: "2026-11-03T00:00:00+0000",
    });
  });

  it("maps old and new severities, the most severe impact winning", () => {
    expect(sonarSeverity({ severity: "CRITICAL" })).toBe("high");
    expect(sonarSeverity({ severity: "MINOR", impacts: [{ severity: "HIGH" }] })).toBe("high");
    expect(sonarSeverity({ impacts: [{ severity: "LOW" }, { severity: "MEDIUM" }] })).toBe(
      "medium",
    );
    expect(sonarSeverity({ severity: "INFO" })).toBe("info");
  });
});

/** A fake Snyk, Wiz and Sonar: answers by URL, and records what was asked. */
function fakeApis() {
  const calls: { url: string; init: RequestInit }[] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const u = new URL(url);
    if (u.host === "api.snyk.io") {
      if (u.pathname === "/rest/self") return json({ data: { attributes: { name: "CI bot" } } });
      if (u.pathname.endsWith("/projects")) {
        return json({
          data: [
            {
              id: "pr-1",
              attributes: {
                name: "acme/api:package.json",
                type: "npm",
                target_file: "package.json",
                status: "active",
              },
            },
            { id: "pr-old", attributes: { name: "old", status: "inactive" } },
          ],
          links: {},
        });
      }
      if (u.pathname.endsWith("/issues")) {
        if (!u.searchParams.has("starting_after")) {
          return json({
            data: [snykIssue({ effective_severity_level: "medium" })],
            links: { next: `/orgs/${ORG}/issues?starting_after=p2&version=2024-10-15` },
          });
        }
        return json({ data: [{ ...snykIssue(), id: "issue-2" }], links: {} });
      }
    }
    if (u.host === "sonar.acme.com" && u.pathname === "/api/issues/search") {
      return json({
        issues: [
          {
            key: "AX-1",
            rule: "ts:S2068",
            severity: "CRITICAL",
            message: "Hard-coded password",
            component: "acme_api:src/db.ts",
            line: 3,
          },
        ],
        paging: { total: 1 },
      });
    }
    if (url === "https://auth.app.wiz.io/oauth/token") {
      return json({ access_token: "wiz-bearer", expires_in: 3600 });
    }
    if (u.host === "api.us17.app.wiz.io") {
      const body = JSON.parse(String(init.body)) as { query: string };
      if (body.query.includes("sastFindings")) {
        return json({ data: { sastFindings: { nodes: [], pageInfo: { hasNextPage: false } } } });
      }
      return json({
        data: {
          vulnerabilityFindings: {
            nodes: [
              {
                id: "w1",
                name: "CVE-2021-23337",
                detailedName: "lodash",
                severity: "CRITICAL",
                vulnerableAsset: { name: "acme/api/main", repositoryName: "acme/api" },
              },
            ],
            pageInfo: { hasNextPage: false },
          },
        },
      });
    }
    return json({ errors: [{ detail: "unexpected" }] }, 404);
  };
  return { fetch, calls };
}

async function service(
  link: Project["security"] = undefined,
  claims: SecurityFindingClaim[] = [],
  reports?: SecurityReportStore,
) {
  forgetWizTokens();
  const secrets = new MemorySecretStore();
  await secrets.set("snyk.token", "snyk-secret");
  await secrets.set("wiz.clientSecret", "wiz-secret");
  await secrets.set("sonar.token", "sonar-secret");
  const apis = fakeApis();
  const started: StartSessionRequest[] = [];
  const recorded: Array<{ sessionId: string; findings: SecurityFindingRef[] }> = [];
  const p = {
    id: "p1",
    kind: "github",
    github: { owner: "acme", repo: "api", remoteUrl: "", defaultBranch: "main" },
    security: link ?? {
      snyk: { targets: [{ id: TARGET, name: "acme/api" }] },
      wiz: { repository: "acme/api", projectId: "" },
    },
    sonar: { keys: [{ key: "acme_api", path: "" }], checkName: "", analysis: "pullRequest" },
  } as Project;
  const svc = new SecurityService({
    settings: () => ({
      snyk: { region: "us", orgId: ORG },
      wiz: {
        apiUrl: "https://api.us17.app.wiz.io/graphql",
        authUrl: "https://auth.app.wiz.io/oauth/token",
        clientId: "codefactory",
      },
      sonar: { url: "https://sonar.acme.com", organization: "" },
    }),
    secrets,
    projects: { get: () => p },
    startSession: async (req) => {
      started.push(req);
      return { status: "started", sessionId: "s-9" } as never;
    },
    fetch: apis.fetch,
    now: () => new Date("2026-12-06T10:00:00.000Z"),
    claims: () => claims,
    recordFixFindings: (sessionId, findings) => recorded.push({ sessionId, findings }),
    ...(reports ? { reports } : {}),
  });
  return { svc, apis, started, recorded };
}

describe("the stored security report", () => {
  it("is shown after a restart until refreshed, and read again under other links or credentials", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codefactory-security-"));
    const database = openDatabase(join(dir, "codefactory.db"));
    try {
      const reports = new DbSecurityReportStore(database.db);
      const first = await service(undefined, [], reports);
      const report = await first.svc.report("p1");
      expect(reports.get("p1")?.report).toEqual(report);
      // A new process (a restart) shows the stored report without asking the tools.
      const second = await service(undefined, [], reports);
      expect(await second.svc.report("p1")).toEqual(report);
      expect(second.apis.calls).toHaveLength(0);
      // Refresh reads the tools again.
      await second.svc.report("p1", { fresh: true });
      expect(second.apis.calls.length).toBeGreaterThan(0);
      // Other links read again.
      const relinked = await service(
        { wiz: { repository: "acme/api", projectId: "" } },
        [],
        reports,
      );
      await relinked.svc.report("p1");
      expect(relinked.apis.calls.length).toBeGreaterThan(0);
      // Checking the connections (new credentials) forgets every stored report.
      await relinked.svc.status();
      expect(reports.get("p1")).toBeNull();
    } finally {
      database.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the security service", () => {
  it("reports both connections without sending the secrets anywhere else", async () => {
    const { svc, apis } = await service();
    expect(await svc.status()).toEqual([
      { source: "snyk", state: "connected", hasSecret: true, user: "CI bot", error: null },
      { source: "wiz", state: "connected", hasSecret: true, user: "codefactory", error: null },
    ]);
    const snyk = apis.calls.find((c) => c.url.includes("snyk.io"));
    expect(new Headers(snyk?.init.headers).get("authorization")).toBe("token snyk-secret");
    const wiz = apis.calls.find((c) => c.url.includes("/graphql"));
    expect(new Headers(wiz?.init.headers).get("authorization")).toBe("Bearer wiz-bearer");
    // The secrets only ever go to their own hosts.
    for (const c of apis.calls) {
      const sent = `${c.url} ${JSON.stringify(c.init.headers)} ${String(c.init.body ?? "")}`;
      if (sent.includes("snyk-secret")) expect(c.url).toMatch(/^https:\/\/api\.snyk\.io\//);
      if (sent.includes("wiz-secret")) expect(c.url).toBe("https://auth.app.wiz.io/oauth/token");
    }
  });

  it("lists the open issues of both sources, most severe first, across Snyk's pages", async () => {
    const { svc } = await service();
    const report = await svc.report("p1");
    const [snyk, wiz] = report.sources;
    expect(snyk).toMatchObject({ source: "snyk", state: "ok", total: 2 });
    expect(snyk?.findings.map((f) => [f.id, f.severity])).toEqual([
      ["issue-2", "high"],
      ["issue-1", "medium"],
    ]);
    expect(wiz).toMatchObject({ source: "wiz", state: "ok", total: 1 });
    expect(report.sources[2]).toMatchObject({ source: "sonar", state: "ok", total: 1 });
    expect(report.sources[2]?.findings[0]).toMatchObject({ severity: "high", file: "src/db.ts" });
  });

  it("reads only the asked source for the factory, cached until read fresh", async () => {
    const { svc, apis } = await service();
    const snyk = await svc.source("p1", "snyk");
    expect(snyk).toMatchObject({ source: "snyk", state: "ok", total: 2 });
    const hosts = () => new Set(apis.calls.map((c) => new URL(c.url).host));
    // Neither Wiz nor SonarQube was asked.
    expect([...hosts()]).toEqual(["api.snyk.io"]);
    const asked = apis.calls.length;
    await svc.source("p1", "snyk");
    expect(apis.calls.length).toBe(asked);
    await svc.source("p1", "snyk", { fresh: true });
    expect(apis.calls.length).toBeGreaterThan(asked);
    expect([...hosts()]).toEqual(["api.snyk.io"]);
  });

  it("says which source isn't set up or linked", async () => {
    const { svc } = await service({ snyk: { targets: [{ id: TARGET, name: "acme/api" }] } });
    expect((await svc.report("p1")).sources.map((s) => s.state)).toEqual(["ok", "unlinked", "ok"]);
  });

  it("starts one session with the chosen issues as its brief", async () => {
    const { svc, started } = await service();
    expect(
      await svc.fix("p1", {
        findings: [
          { source: "wiz", id: "w1" },
          { source: "snyk", id: "gone" },
        ],
      }),
    ).toEqual({ sessionId: "s-9" });
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({
      projectId: "p1",
      title: "Fix critical security issue: CVE-2021-23337 in lodash",
      workKey: expect.stringMatching(/^security:[0-9a-f]{16}$/),
    });
    expect(started[0]?.input?.text).toContain("[critical] Wiz dependency lodash");
    expect(started[0]?.input?.text).not.toContain("gone");
    await expect(svc.fix("p1", { findings: [{ source: "snyk", id: "gone" }] })).rejects.toThrow(
      /aren't open any more/,
    );
  });

  it("records the session's findings, and refuses ones another fix is still working on", async () => {
    const claim = (state: SecurityFindingClaim["state"]): SecurityFindingClaim => ({
      source: "wiz",
      id: "w1",
      holder: "factory",
      state,
      holderId: "item-1",
      sessionId: null,
      title: "Wiz: lodash",
      pr: null,
      at: "2026-12-06T09:00:00.000Z",
    });
    const busy = await service(undefined, [claim("pr_open")]);
    await expect(busy.svc.fix("p1", { findings: [{ source: "wiz", id: "w1" }] })).rejects.toThrow(
      /already being fixed/,
    );
    expect(busy.started).toHaveLength(0);
    // A fix that failed lets the finding be fixed again; the new session records what it holds.
    const free = await service(undefined, [claim("failed")]);
    await free.svc.fix("p1", { findings: [{ source: "wiz", id: "w1" }] });
    expect(free.recorded).toEqual([{ sessionId: "s-9", findings: [{ source: "wiz", id: "w1" }] }]);
  });
});

describe("reading SonarQube issues page by page", () => {
  it("reads past Sonar's first page of 500, up to SONAR_FINDINGS_MAX", async () => {
    const total = 1_200;
    const pages: number[] = [];
    const fetch = async (url: string) => {
      const u = new URL(url);
      const page = Number(u.searchParams.get("p"));
      const size = Number(u.searchParams.get("ps"));
      pages.push(page);
      const from = (page - 1) * size;
      const issues = Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, i) => ({
        key: `AX-${from + i}`,
        rule: "ts:S1",
        severity: "MAJOR",
        message: `Issue ${from + i}`,
        component: "acme_api:src/a.ts",
      }));
      return new Response(JSON.stringify({ issues, paging: { total } }), {
        headers: { "content-type": "application/json" },
      });
    };
    const read = await sonarFindings(
      fetch,
      { url: "https://sonar.acme.com", organization: "", token: "t" },
      [{ key: "acme_api", path: "" }],
    );
    expect(pages).toEqual([1, 2, 3]);
    expect(read.findings).toHaveLength(total);
    expect(read.findings.at(-1)?.id).toBe("AX-1199");
    expect(read.more).toBe(false);
  });
});
