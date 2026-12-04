import type { GithubPr, Project, RawEventEnvelope, SonarLink } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { MemorySecretStore } from "../src/services/secrets";
import { prFeedbackFor } from "../src/services/sessions/pr-feedback";
import {
  type FetchLike,
  fileOf,
  parseGate,
  parseHotspots,
  parseIssues,
  sonarErrorText,
  sonarQuery,
} from "../src/services/sonar/client";
import { mergeFound, parseProperties, parseWorkflow } from "../src/services/sonar/detect";
import { SonarService } from "../src/services/sonar/service";

const link: SonarLink = {
  keys: [
    { path: "apps/offer-api", key: "acme_offer-api" },
    { path: "apps/web", key: "acme_web" },
  ],
  checkName: "",
  analysis: "pullRequest",
};

const offerKey = { path: "apps/offer-api", key: "acme_offer-api" };

const pr: GithubPr = {
  id: "p1:42",
  projectId: "p1",
  number: 42,
  title: "Offer API",
  state: "open",
  url: "https://github.com/o/r/pull/42",
  author: "me",
  headBranch: "feature/offer",
  baseBranch: "main",
  headSha: "abc1234",
  checks: {
    state: "failure",
    total: 2,
    passed: 1,
    failed: 1,
    pending: 0,
    checks: [
      { name: "build", status: "completed", conclusion: "success", url: null },
      {
        name: "SonarQube Code Analysis",
        status: "completed",
        conclusion: "failure",
        url: "https://sonar.acme.com/dashboard?id=acme_offer-api&pullRequest=42",
      },
    ],
  },
  reviewDecision: "none",
  reviews: [],
  mergeable: "mergeable",
  linkedIssues: [],
  commits: [],
  sessionId: "s-1",
  createdAt: null,
  updatedAt: "2026-12-03T00:00:00.000Z",
  mergedAt: null,
  closedAt: null,
};

/** A Sonar server: answers by path, records each call's URL and auth header. */
function fakeSonar(routes: Record<string, { status?: number; body: unknown }>) {
  const calls: { url: string; auth: string | null }[] = [];
  const fetch: FetchLike = async (url, init) => {
    const headers = new Headers(init.headers);
    calls.push({ url, auth: headers.get("authorization") });
    const path = new URL(url).pathname;
    const key =
      new URL(url).searchParams.get("projectKey") ?? new URL(url).searchParams.get("componentKeys");
    const route = routes[`${path}?${key ?? ""}`] ?? routes[path];
    if (!route)
      return new Response(JSON.stringify({ errors: [{ msg: "Not found" }] }), { status: 404 });
    const text = typeof route.body === "string" ? route.body : JSON.stringify(route.body);
    return new Response(text, { status: route.status ?? 200 });
  };
  return { fetch, calls };
}

function service(
  fetch: FetchLike,
  opts: { url?: string; token?: string | null; sonar?: SonarLink } = {},
) {
  const secrets = new MemorySecretStore();
  if (opts.token !== null) void secrets.set("sonar.token", opts.token ?? "squ_test");
  const project = { id: "p1", path: "/repo", sonar: opts.sonar ?? link } as Project;
  return new SonarService({
    settings: () => ({ url: opts.url ?? "https://sonar.acme.com", organization: "" }),
    secrets,
    projects: { get: () => project },
    pr: async () => pr,
    fetch,
    now: () => new Date("2026-12-03T01:00:00.000Z"),
  });
}

const gateFailed = {
  projectStatus: {
    status: "ERROR",
    conditions: [
      {
        status: "ERROR",
        metricKey: "new_coverage",
        comparator: "LT",
        errorThreshold: "80",
        actualValue: "61.5",
      },
      {
        status: "OK",
        metricKey: "new_duplicated_lines_density",
        comparator: "GT",
        errorThreshold: "3",
        actualValue: "0.0",
      },
    ],
  },
};
const issues = {
  paging: { total: 2 },
  issues: [
    {
      key: "AX1",
      rule: "typescript:S1854",
      severity: "MAJOR",
      type: "CODE_SMELL",
      message: "Remove this useless assignment.",
      component: "acme_offer-api:src/offer.ts",
      line: 12,
    },
    {
      key: "AX2",
      rule: "typescript:S2068",
      impacts: [{ severity: "LOW" }, { severity: "HIGH" }],
      message: "Review this hard-coded password.",
      component: "acme_offer-api:apps/offer-api/src/config.ts",
      textRange: { startLine: 3 },
    },
  ],
};
const hotspots = {
  paging: { total: 1 },
  hotspots: [
    {
      key: "H1",
      ruleKey: "typescript:S5332",
      vulnerabilityProbability: "LOW",
      message: "Using http is insecure.",
      component: "acme_offer-api:src/client.ts",
      line: 7,
    },
  ],
};

describe("Sonar's API", () => {
  it("builds queries for a pull request, a branch, and SonarCloud's organization", () => {
    const server = { url: "https://sonar.acme.com", organization: "acme" };
    expect(sonarQuery(server, { pullRequest: 42 }, { projectKey: "k" })).toBe(
      "projectKey=k&pullRequest=42",
    );
    expect(sonarQuery(server, { branch: "feature/x" }, {})).toBe("branch=feature%2Fx");
    expect(sonarQuery({ url: "https://sonarcloud.io", organization: "acme" }, null, {})).toBe(
      "organization=acme",
    );
  });

  it("reads the gate's failing conditions, issues with repository paths, and hotspots", () => {
    expect(parseGate(gateFailed)).toEqual({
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
    });
    const read = parseIssues(issues, offerKey);
    expect(read.total).toBe(2);
    expect(read.issues.map((i) => [i.file, i.line, i.severity])).toEqual([
      ["apps/offer-api/src/offer.ts", 12, "MAJOR"],
      ["apps/offer-api/src/config.ts", 3, "HIGH"],
    ]);
    expect(parseHotspots(hotspots, offerKey).hotspots[0]).toMatchObject({
      file: "apps/offer-api/src/client.ts",
      rule: "typescript:S5332",
      probability: "LOW",
    });
    expect(fileOf("acme_offer-api", offerKey)).toBeNull();
    expect(fileOf("other:src/a.ts", offerKey)).toBeNull();
    expect(parseGate("nonsense")).toEqual({ gate: "NONE", conditions: [] });
  });

  it("says a refused token plainly", () => {
    expect(sonarErrorText(401, "")).toMatch(/refused the token/);
    expect(sonarErrorText(400, JSON.stringify({ errors: [{ msg: "Unknown branch" }] }))).toBe(
      "Sonar answered 400: Unknown branch",
    );
  });
});

describe("finding Sonar keys in the repository", () => {
  it("reads properties files, with their folder or base dir", () => {
    expect(
      parseProperties(
        "sonar.projectKey=acme_offer-api\nsonar.sources=src\n",
        "apps/offer-api/sonar-project.properties",
      ),
    ).toEqual([
      {
        path: "apps/offer-api",
        key: "acme_offer-api",
        source: "apps/offer-api/sonar-project.properties",
      },
    ]);
    expect(
      parseProperties(
        "sonar.projectKey = acme\nsonar.projectBaseDir=apps/web\n",
        "sonar-project.properties",
      )[0],
    ).toMatchObject({
      path: "apps/web",
      key: "acme",
    });
    expect(parseProperties("# no key\n", "sonar-project.properties")).toEqual([]);
  });

  it("reads scanner arguments in workflows, pairing keys with base dirs", () => {
    const yml = `
      - run: npx sonar-scanner -Dsonar.projectKey=acme_api -Dsonar.projectBaseDir=apps/api
      - run: npx sonar-scanner -Dsonar.projectKey=acme_web -Dsonar.projectBaseDir=apps/web`;
    expect(parseWorkflow(yml, ".github/workflows/ci.yml").map((f) => [f.path, f.key])).toEqual([
      ["apps/api", "acme_api"],
      ["apps/web", "acme_web"],
    ]);
    expect(parseWorkflow(["-Dsonar.projectKey=$", "{{ matrix.key }}"].join(""), "w.yml")).toEqual(
      [],
    );
    expect(
      mergeFound([
        { path: "b", key: "k2", source: "x" },
        { path: "a", key: "k1", source: "x" },
        { path: "z", key: "k1", source: "y" },
      ]).map((f) => f.key),
    ).toEqual(["k1", "k2"]);
  });
});

describe("SonarService", () => {
  it("is unconfigured without an address or token, and connected when Sonar knows the token", async () => {
    const sonar = fakeSonar({
      "/api/server/version": { body: "10.7.0.96327" },
      "/api/users/current": { body: { isLoggedIn: true, login: "pat", name: "Pat" } },
    });
    expect((await service(sonar.fetch, { token: null }).status()).state).toBe("unconfigured");
    expect((await service(sonar.fetch, { url: "" }).status()).state).toBe("unconfigured");
    expect(await service(sonar.fetch).status()).toMatchObject({
      state: "connected",
      version: "10.7.0.96327",
      user: "Pat",
    });
    // The token is the basic-auth login; it never appears in a URL.
    expect(sonar.calls[0]?.auth).toBe(`Basic ${Buffer.from("squ_test:").toString("base64")}`);
    expect(sonar.calls.every((c) => !c.url.includes("squ_test"))).toBe(true);
  });

  it("reports a refused token", async () => {
    const sonar = fakeSonar({ "/api/users/current": { status: 401, body: "" } });
    const status = await service(sonar.fetch, { token: "squ_secret123" }).status();
    expect(status).toMatchObject({ state: "error" });
    // The shape of the stored token is shown; the token itself never is.
    expect(status.error).toContain('13 characters, starts "squ_"');
    expect(status.error).not.toContain("secret123");
  });

  it("reads each Sonar project the pull request has an analysis for, failing first", async () => {
    const sonar = fakeSonar({
      "/api/qualitygates/project_status?acme_offer-api": { body: gateFailed },
      "/api/issues/search?acme_offer-api": { body: issues },
      "/api/hotspots/search?acme_offer-api": { body: hotspots },
    });
    const sonarService = service(sonar.fetch);
    const report = await sonarService.report("p1", 42);
    // acme_web has no analysis for this PR (404): left out.
    expect(report.projects.map((p) => [p.key, p.gate, p.issuesTotal, p.hotspotsTotal])).toEqual([
      ["acme_offer-api", "ERROR", 2, 1],
    ]);
    expect(report.pullRequest).toBe(42);
    expect(sonar.calls.some((c) => c.url.includes("pullRequest=42"))).toBe(true);
    // The same head commit within two minutes is not read again.
    const before = sonar.calls.length;
    await sonarService.report("p1", 42);
    expect(sonar.calls.length).toBe(before);
    await sonarService.report("p1", 42, { fresh: true });
    expect(sonar.calls.length).toBeGreaterThan(before);
  });

  it("gives the agent Sonar's details only when the failed check is Sonar's", async () => {
    const sonar = fakeSonar({
      "/api/qualitygates/project_status?acme_offer-api": { body: gateFailed },
      "/api/issues/search?acme_offer-api": { body: issues },
      "/api/hotspots/search?acme_offer-api": { body: hotspots },
    });
    const text = await service(sonar.fetch).feedbackText(pr);
    expect(text).toContain("apps/offer-api/src/offer.ts:12 typescript:S1854 [MAJOR]");
    expect(text).toContain("hotspot apps/offer-api/src/client.ts:7");
    const buildFailed: GithubPr = {
      ...pr,
      checks: {
        ...pr.checks,
        checks: [
          { name: "build", status: "completed", conclusion: "failure", url: null },
          {
            name: "SonarQube Code Analysis",
            status: "completed",
            conclusion: "success",
            url: null,
          },
        ],
      },
    };
    expect(await service(sonar.fetch).feedbackText(buildFailed)).toBeNull();
    // Sonar unreachable: no details, and no error for the caller.
    const down: FetchLike = async () => {
      throw new Error("ECONNREFUSED");
    };
    expect(await service(down).feedbackText(pr)).toBeNull();
  });

  it("the CI failure message carries Sonar's details", () => {
    const event: RawEventEnvelope = {
      seq: 1,
      sessionId: null,
      type: "pr.checks_failed",
      ts: "2026-12-03T01:00:00.000Z",
      payload: { pr },
    };
    const [feedback] = prFeedbackFor(event, [], "Sonar project acme_offer-api: quality gate ERROR");
    expect(feedback?.text).toContain("Sonar's quality gate, issues and hotspots");
    expect(feedback?.text).toContain("acme_offer-api: quality gate ERROR");
    expect(prFeedbackFor(event)[0]?.text).not.toContain("Sonar's quality gate");
  });
});
