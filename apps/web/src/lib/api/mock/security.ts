import type { SecurityFinding, SecurityReport, SecuritySource } from "@codefactory/contracts";
import type { SecurityApi } from "../security-api";
import type { MockWorld } from "./world";

const finding = (f: Partial<SecurityFinding> & Pick<SecurityFinding, "source" | "id">) =>
  ({
    title: "Issue",
    severity: "medium",
    kind: "dependency",
    package: null,
    fix: null,
    refs: [],
    file: null,
    line: null,
    url: null,
    where: null,
    introducedAt: "2026-11-20T09:00:00.000Z",
    ...f,
  }) satisfies SecurityFinding;

const FINDINGS: SecurityFinding[] = [
  finding({
    source: "snyk",
    id: "snyk-1",
    title: "Prototype Pollution",
    severity: "high",
    package: { name: "lodash", version: "4.17.15" },
    fix: "Upgrade lodash to 4.17.21",
    refs: ["SNYK-JS-LODASH-590103", "CVE-2020-8203"],
    url: "https://security.snyk.io/vuln/SNYK-JS-LODASH-590103",
    where: "package.json",
  }),
  finding({
    source: "snyk",
    id: "snyk-2",
    title: "Path Traversal",
    severity: "medium",
    kind: "code",
    refs: ["javascript/PT"],
    file: "src/server/files.ts",
    line: 42,
  }),
  finding({
    source: "wiz",
    id: "wiz-1",
    title: "CVE-2024-4068 in braces",
    severity: "critical",
    package: { name: "braces", version: "3.0.2" },
    fix: "Upgrade to 3.0.3",
    refs: ["CVE-2024-4068"],
    file: "pnpm-lock.yaml",
  }),
  finding({
    source: "wiz",
    id: "wiz-2",
    title: "Hardcoded Secret",
    severity: "high",
    kind: "secret",
    refs: ["CWE-547"],
    file: "scripts/deploy.ts",
    line: 7,
  }),
];

/**
 * The mock client's Snyk, Wiz and SonarQube (`docs/security-issues.md`): connected once set up (the mock's
 * keychain isn't consulted), a few open issues for each linked source, and a fix and a Reset that
 * change nothing real.
 */
export function mockSecurityApi(world: MockWorld): SecurityApi {
  const project = (id: string) => world.snapshot.projects.find((p) => p.id === id);
  return {
    async status() {
      const { snyk, wiz } = world.snapshot.settings;
      return {
        connections: [
          snyk.orgId
            ? { source: "snyk", state: "connected", hasSecret: true, user: "Mock bot", error: null }
            : { source: "snyk", state: "unconfigured", hasSecret: false, user: null, error: null },
          wiz.apiUrl && wiz.clientId
            ? {
                source: "wiz",
                state: "connected",
                hasSecret: true,
                user: wiz.clientId,
                error: null,
              }
            : { source: "wiz", state: "unconfigured", hasSecret: false, user: null, error: null },
        ],
      };
    },
    async report(projectId): Promise<SecurityReport> {
      const p = project(projectId);
      const link = p?.security;
      const part = (source: SecuritySource, linked: boolean) => {
        const findings = linked ? FINDINGS.filter((f) => f.source === source) : [];
        return {
          source,
          state: linked ? ("ok" as const) : ("unlinked" as const),
          error: null,
          findings,
          total: findings.length,
        };
      };
      return {
        fetchedAt: new Date().toISOString(),
        sources: [
          part("snyk", Boolean(link?.snyk)),
          part("wiz", Boolean(link?.wiz)),
          part("sonar", Boolean(p?.sonar)),
        ],
      };
    },
    async snykTargets(projectId) {
      const p = project(projectId);
      const name = p?.kind === "github" ? `${p.github.owner}/${p.github.repo}` : "acme/app";
      return {
        targets: [
          { id: "3f9c0a52-6a7e-4d2b-9a43-0f8e6c1d2b7a", name, url: `https://github.com/${name}` },
        ],
      };
    },
    async claims() {
      // One finding in a factory batch with its pull request open, one merged by an automation.
      const at = new Date().toISOString();
      const sessionId = world.snapshot.sessions[0]?.id ?? null;
      return {
        claims: [
          {
            source: "snyk" as const,
            id: "snyk-1",
            holder: "factory" as const,
            state: "pr_open" as const,
            holderId: "fi-mock-snyk",
            sessionId,
            title: "Snyk: upgrade the vulnerable package",
            pr: { number: 61, url: "https://github.com/acme/app/pull/61", state: "open" as const },
            at,
          },
          {
            source: "wiz" as const,
            id: "wiz-1",
            holder: "automation" as const,
            state: "merged" as const,
            holderId: "run-mock-wiz",
            sessionId,
            title: "Fix 1 security issue",
            pr: {
              number: 58,
              url: "https://github.com/acme/app/pull/58",
              state: "merged" as const,
            },
            at,
          },
        ],
      };
    },
    async fix() {
      return { sessionId: world.snapshot.sessions[0]?.id ?? "s-mock" };
    },
    async reset() {
      // The mock's claims both have a pull request open or merged: nothing to free.
      return { batches: 0, findings: 0 };
    },
  };
}
