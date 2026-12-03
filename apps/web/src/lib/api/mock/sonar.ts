import type { SonarConnection, SonarReport } from "@codefactory/contracts";
import type { SonarApi } from "../sonar-api";
import type { MockWorld } from "./world";

/**
 * The mock client's Sonar (`docs/sonar.md`): connected once an address is set (the mock's keychain
 * isn't consulted), keys "found" under `apps/`, and a failing gate on every pull request of a
 * linked project.
 */
export function mockSonarApi(world: MockWorld): SonarApi {
  const project = (id: string) => world.snapshot.projects.find((p) => p.id === id);
  return {
    async status(): Promise<SonarConnection> {
      const { url } = world.snapshot.settings.sonar;
      return url
        ? {
            state: "connected",
            url,
            hasToken: true,
            version: "10.7.0.96327",
            user: "Mock User",
            error: null,
          }
        : { state: "unconfigured", url, hasToken: false, version: null, user: null, error: null };
    },
    async report(projectId, number): Promise<SonarReport> {
      const keys = project(projectId)?.sonar?.keys ?? [];
      const url = world.snapshot.settings.sonar.url || "https://sonar.example.com";
      return {
        pullRequest: number,
        branch: null,
        fetchedAt: new Date().toISOString(),
        projects: keys.slice(0, 2).map((k, i) => ({
          key: k.key,
          path: k.path,
          gate: i === 0 ? "ERROR" : "OK",
          conditions:
            i === 0
              ? [
                  {
                    metric: "new_coverage",
                    status: "ERROR",
                    comparator: "LT",
                    threshold: "80",
                    actual: "61.5",
                  },
                  {
                    metric: "new_violations",
                    status: "ERROR",
                    comparator: "GT",
                    threshold: "0",
                    actual: "2",
                  },
                ]
              : [],
          issues:
            i === 0
              ? [
                  {
                    key: "AX1",
                    rule: "typescript:S1854",
                    severity: "MAJOR",
                    type: "CODE_SMELL",
                    message: 'Remove this useless assignment to variable "total".',
                    file: `${k.path ? `${k.path}/` : ""}src/invoices.ts`,
                    line: 42,
                  },
                  {
                    key: "AX2",
                    rule: "typescript:S3776",
                    severity: "CRITICAL",
                    type: "CODE_SMELL",
                    message:
                      "Refactor this function to reduce its Cognitive Complexity from 21 to the 15 allowed.",
                    file: `${k.path ? `${k.path}/` : ""}src/export.ts`,
                    line: 8,
                  },
                ]
              : [],
          issuesTotal: i === 0 ? 2 : 0,
          hotspots:
            i === 0
              ? [
                  {
                    key: "H1",
                    rule: "typescript:S5332",
                    probability: "LOW",
                    message: "Make sure that using clear-text protocols is safe here.",
                    file: `${k.path ? `${k.path}/` : ""}src/client.ts`,
                    line: 7,
                  },
                ]
              : [],
          hotspotsTotal: i === 0 ? 1 : 0,
          url: `${url}/dashboard?id=${encodeURIComponent(k.key)}&pullRequest=${number}`,
          error: null,
        })),
      };
    },
    async detect() {
      return {
        keys: [
          {
            path: "apps/billing-api",
            key: "acme_billing-api",
            source: "apps/billing-api/sonar-project.properties",
          },
          { path: "apps/web", key: "acme_web", source: ".github/workflows/ci.yml" },
        ],
      };
    },
  };
}
