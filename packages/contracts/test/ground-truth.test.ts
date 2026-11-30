import { describe, expect, it } from "vitest";
import {
  diffFacts,
  EventEnvelope,
  emptyGroundTruth,
  GroundTruth,
  GroundTruthResponse,
  gateAsCheck,
  ProjectCheck,
  ProjectFacts,
  parseMinVersion,
  proposeGates,
  SURVEY_DRAFT_SLUGS,
  SurveyDraftSubmission,
} from "../src";
import { ts } from "./fixtures";

/** Ground truth (§12.8): the facts, the record, its event and the TypeScript preset. */

const roundTrip = <T>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(schema.parse(value))));

function facts(over: Partial<ProjectFacts> = {}): ProjectFacts {
  return ProjectFacts.parse({
    ref: { kind: "commit", branch: "main", sha: "abc1234def" },
    languages: [{ name: "typescript", source: { path: "package.json" } }],
    typescript: { declared: "^5.8.0", resolved: "5.8.3", source: { path: "package.json" } },
    packageManagers: [{ name: "pnpm", version: "10.12.1", source: { path: "pnpm-lock.yaml" } }],
    workspaces: {
      tool: "pnpm",
      patterns: ["apps/*"],
      packages: [{ path: "apps/web", name: "@acme/web" }],
      source: { path: "pnpm-workspace.yaml" },
    },
    scripts: [
      { package: ".", name: "lint", command: "biome check", source: { path: "package.json" } },
      { package: ".", name: "typecheck", command: "tsc -b", source: { path: "package.json" } },
      { package: ".", name: "test", command: "vitest run", source: { path: "package.json" } },
    ],
    tools: [
      {
        tool: "@biomejs/biome",
        role: "lint",
        config: "biome.json",
        source: { path: "biome.json" },
      },
      {
        tool: "typescript",
        role: "types",
        config: "tsconfig.json",
        source: { path: "package.json" },
      },
      { tool: "vitest", role: "tests", config: null, source: { path: "package.json" } },
    ],
    ci: [
      {
        workflow: ".github/workflows/ci.yml",
        name: "CI",
        jobs: [{ id: "check", name: "Check", runs: ["pnpm install", "pnpm test"] }],
      },
    ],
    testLocations: [{ pattern: "**/*.test.ts", source: { path: "package.json" } }],
    toolConfigs: ["biome.json", "tsconfig.json"],
    limits: [],
    ...over,
  });
}

describe("ground truth contracts", () => {
  it("round-trips the facts, the record and its event", () => {
    const f = facts();
    expect(roundTrip(ProjectFacts, f)).toEqual(f);
    const gt: GroundTruth = {
      ...emptyGroundTruth("p1", ts),
      facts: f,
      proposal: proposeGates(f),
      fingerprint: "h1",
      scannedAt: ts,
      changes: {
        at: ts,
        from: "a",
        to: "b",
        changes: [{ kind: "added", fact: "Script test (.)", before: null, after: "vitest run" }],
      },
      survey: {
        id: "s1",
        sessionId: "sess1",
        provider: "claude",
        status: "running",
        trigger: "button",
        drafts: [{ kind: "architecture", slug: SURVEY_DRAFT_SLUGS.architecture }],
        reminders: 0,
        error: null,
        startedAt: ts,
        finishedAt: null,
      },
    };
    expect(roundTrip(GroundTruth, gt)).toEqual(gt);
    const event = {
      type: "ground_truth.updated",
      sessionId: null,
      seq: 1,
      ts,
      payload: { groundTruth: gt },
    };
    expect(roundTrip(EventEnvelope, event)).toEqual(event);
    const res = {
      groundTruth: gt,
      waitingDrafts: [SURVEY_DRAFT_SLUGS.unknowns],
      currentChecks: [],
      currentProtectedPaths: [],
    };
    expect(roundTrip(GroundTruthResponse, res)).toEqual(res);
  });

  it("accepts a folder scan and every survey slug as a context slug", () => {
    expect(ProjectFacts.parse({ ...facts(), ref: { kind: "folder" } }).ref.kind).toBe("folder");
    for (const kind of ["architecture", "conventions", "how_to_run", "unknowns"] as const) {
      const sub = {
        kind,
        title: "T",
        summary: "S",
        keywords: ["k"],
        sources: ["package.json"],
        body: "B",
      };
      expect(SurveyDraftSubmission.parse(sub).kind).toBe(kind);
    }
  });
});

describe("parseMinVersion", () => {
  it("reads versions and the lowest version of a range", () => {
    expect(parseMinVersion("6.1.2")).toEqual({ major: 6, minor: 1 });
    expect(parseMinVersion("^5.9.0")).toEqual({ major: 5, minor: 9 });
    expect(parseMinVersion(">=6.1 <7")).toEqual({ major: 6, minor: 1 });
    expect(parseMinVersion("~6.x")).toEqual({ major: 6, minor: 0 });
    expect(parseMinVersion("latest")).toBeNull();
    expect(parseMinVersion(null)).toBeNull();
  });
});

describe("proposeGates (the TypeScript preset)", () => {
  const byId = (f: ProjectFacts) => Object.fromEntries(proposeGates(f).gates.map((g) => [g.id, g]));

  it("uses the project's own scripts and its package manager", () => {
    const g = byId(facts());
    expect(g.lint).toMatchObject({
      command: "pnpm run lint",
      stage: "turn",
      kind: "lint",
      needsInstall: [],
    });
    expect(g.types).toMatchObject({ command: "pnpm run typecheck", stage: "turn" });
    expect(g.tests).toMatchObject({
      command: "pnpm run test",
      stage: "pr",
      timeoutSec: 1800,
      ciCheck: "Check",
    });
    expect(g.audit).toMatchObject({ command: "pnpm audit --prod", kind: "security", stage: "pr" });
    expect(g.knip?.needsInstall).toEqual(["knip"]);
    expect(g.jscpd?.command).toBe("pnpm exec jscpd --exitCode 1 --gitignore .");
  });

  it("falls back to Oxlint and tsc, and never downloads a tool", () => {
    const f = facts({
      scripts: [],
      packageManagers: [{ name: "npm", version: null, source: { path: "package-lock.json" } }],
    });
    const g = byId(f);
    expect(g.lint).toMatchObject({
      command: "npx --no-install oxlint --deny-warnings",
      needsInstall: ["oxlint"],
    });
    expect(g.types?.command).toBe("npx --no-install tsc --noEmit");
    expect(g.tests).toBeUndefined();
    expect(g.audit?.command).toBe("npm audit --omit=dev");
    for (const gate of Object.values(g))
      expect(gate.command).not.toMatch(/\bdlx\b|npx (?!--no-install)/);
  });

  it("runs an ESLint lint script once per head, with Oxlint after each turn", () => {
    const f = facts({
      scripts: [
        { package: ".", name: "lint", command: "eslint .", source: { path: "package.json" } },
      ],
      tools: [
        {
          tool: "eslint",
          role: "lint",
          config: "eslint.config.mjs",
          source: { path: "eslint.config.mjs" },
        },
      ],
    });
    const p = proposeGates(f);
    expect(
      p.gates.filter((g) => g.kind === "lint").map((g) => `${g.id}:${g.stage}:${g.command}`),
    ).toEqual(["lint-pr:pr:pnpm run lint", "lint:turn:pnpm exec oxlint --deny-warnings"]);
    // No second ESLint run: the plugins belong in the project's own config.
    expect(p.gates.map((g) => g.id)).not.toContain("eslint");
    expect(p.omitted.find((o) => o.id === "eslint")?.reason).toContain(
      "add eslint-plugin-sonarjs and eslint-plugin-security to its config",
    );
  });

  it("keeps ESLint below TypeScript 6.1", () => {
    const p = proposeGates(
      facts({
        typescript: { declared: "^6.0.2", resolved: "6.0.4", source: { path: "package.json" } },
      }),
    );
    expect(p.gates.map((g) => g.id)).toContain("eslint");
    expect(p.omitted.map((o) => o.id)).not.toContain("eslint");
  });

  it("leaves ESLint out on TypeScript 6.1 and newer, and says why", () => {
    const p = proposeGates(
      facts({
        typescript: { declared: "^6.0.0", resolved: "6.1.0", source: { path: "package.json" } },
      }),
    );
    expect(p.gates.map((g) => g.id)).not.toContain("eslint");
    const row = p.omitted.find((o) => o.id === "eslint");
    expect(row?.reason).toContain("below 6.1");
    expect(row?.reason).toContain("6.1.0");
    // The declared range decides when the lockfile couldn't be read.
    const declared = proposeGates(
      facts({
        typescript: { declared: "^7.0.0", resolved: null, source: { path: "package.json" } },
      }),
    );
    expect(declared.omitted.map((o) => o.id)).toContain("eslint");
  });

  it("proposes ESLint with a note when the TypeScript version is unknown", () => {
    const p = proposeGates(
      facts({
        typescript: { declared: "latest", resolved: null, source: { path: "package.json" } },
      }),
    );
    expect(p.gates.find((g) => g.id === "eslint")?.reason).toContain(
      "check the TypeScript version first",
    );
  });

  it("omits the audit for bun and picks yarn's audit by version", () => {
    const bun = proposeGates(
      facts({ packageManagers: [{ name: "bun", version: null, source: { path: "bun.lock" } }] }),
    );
    expect(bun.omitted.map((o) => o.id)).toContain("audit");
    const berry = byId(
      facts({
        packageManagers: [{ name: "yarn", version: "4.5.0", source: { path: "yarn.lock" } }],
      }),
    );
    expect(berry.audit?.command).toBe("yarn npm audit --environment production");
    const classic = byId(
      facts({ packageManagers: [{ name: "yarn", version: null, source: { path: "yarn.lock" } }] }),
    );
    expect(classic.audit?.command).toBe("yarn audit --groups dependencies");
  });

  it("proposes no preset outside TypeScript, but still the protected paths", () => {
    const p = proposeGates(
      facts({ languages: [{ name: "go", source: { path: "go.mod" } }], typescript: null }),
    );
    expect(p.gates).toEqual([]);
    expect(p.omitted[0]?.id).toBe("preset");
    expect(p.protectedPaths.map((x) => x.glob)).toEqual([
      "biome.json",
      "tsconfig.json",
      ".github/workflows/**",
    ]);
  });

  it("writes a gate as a plain project check", () => {
    const tests = proposeGates(facts()).gates.find((g) => g.id === "tests");
    if (!tests) throw new Error("no tests gate");
    const check = gateAsCheck(tests);
    expect(ProjectCheck.strict().parse(check)).toEqual({
      command: "pnpm run test",
      name: "Tests",
      kind: "tests",
      stage: "pr",
      timeoutSec: 1800,
      ciCheck: "Check",
    });
  });

  it("is the same for the same facts", () => {
    expect(proposeGates(facts())).toEqual(proposeGates(facts()));
  });
});

describe("diffFacts", () => {
  it("lists removed, changed and added facts", () => {
    const before = facts();
    const after = facts({
      typescript: { declared: "^6.1.0", resolved: "6.1.1", source: { path: "package.json" } },
      scripts: [
        { package: ".", name: "lint", command: "oxlint", source: { path: "package.json" } },
        { package: ".", name: "e2e", command: "playwright test", source: { path: "package.json" } },
      ],
    });
    const d = diffFacts(before, after);
    expect(d.map((x) => `${x.kind} ${x.fact}`)).toEqual([
      "changed Script lint (.)",
      "removed Script test (.)",
      "removed Script typecheck (.)",
      "changed TypeScript",
      "added Script e2e (.)",
    ]);
    expect(diffFacts(before, facts())).toEqual([]);
  });
});
