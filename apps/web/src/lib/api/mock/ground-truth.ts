import {
  type GroundTruth,
  type GroundTruthResponse,
  gateAsCheck,
  type ProjectFacts,
  proposeGates,
  SURVEY_DRAFT_SLUGS,
} from "@codefactory/contracts";
import type { ContextApi } from "../context-api";
import type { GroundTruthApi } from "../ground-truth-api";
import { ApiRequestError } from "../http";

/** The mock project with ground truth: facts, proposed gates and one survey draft. */
export const MOCK_GROUND_TRUTH_PROJECT = "p-billing";

const AT = "2026-11-30T09:00:00.000Z";
const src = (path: string) => ({ path });

/** A pnpm workspace on TypeScript 6.2, so the preset leaves ESLint out and says why. */
export const MOCK_FACTS: ProjectFacts = {
  ref: { kind: "commit", branch: "main", sha: "4f9c2e1a7b3d" },
  languages: [{ name: "typescript", source: src("tsconfig.json") }],
  typescript: { declared: "~6.2.0", resolved: "6.2.1", source: src("package.json") },
  packageManagers: [{ name: "pnpm", version: "10.12.1", source: src("pnpm-lock.yaml") }],
  workspaces: {
    tool: "pnpm",
    patterns: ["apps/*", "packages/*"],
    packages: [
      { path: "apps/api", name: "@billing/api" },
      { path: "apps/worker", name: "@billing/worker" },
      { path: "packages/shared", name: "@billing/shared" },
    ],
    source: src("pnpm-workspace.yaml"),
  },
  scripts: [
    { package: ".", name: "lint", command: "biome check .", source: src("package.json") },
    { package: ".", name: "test", command: "vitest run", source: src("package.json") },
    { package: ".", name: "typecheck", command: "tsc -b", source: src("package.json") },
    {
      package: "apps/api",
      name: "dev",
      command: "tsx watch src/main.ts",
      source: src("apps/api/package.json"),
    },
  ],
  tools: [
    { tool: "@biomejs/biome", role: "lint", config: "biome.json", source: src("biome.json") },
    {
      tool: "@playwright/test",
      role: "tests",
      config: "playwright.config.ts",
      source: src("playwright.config.ts"),
    },
    { tool: "typescript", role: "types", config: "tsconfig.json", source: src("tsconfig.json") },
    { tool: "vitest", role: "tests", config: "vitest.config.ts", source: src("vitest.config.ts") },
  ],
  ci: [
    {
      workflow: ".github/workflows/ci.yml",
      name: "CI",
      jobs: [
        {
          id: "check",
          name: "Check",
          runs: ["pnpm install --frozen-lockfile", "pnpm typecheck", "pnpm test"],
        },
        { id: "e2e", name: "End-to-end", runs: ["pnpm exec playwright test"] },
      ],
    },
  ],
  testLocations: [
    { pattern: "apps/api/e2e/", source: src("apps/api/e2e") },
    { pattern: "**/*.test.ts", source: src("vitest.config.ts") },
  ],
  toolConfigs: [
    "**/tsconfig.json",
    "biome.json",
    "playwright.config.ts",
    "tsconfig.json",
    "vitest.config.ts",
  ],
  limits: [],
};

/** The survey's architecture document, waiting as a draft. */
export const MOCK_SURVEY_DRAFT = `---
title: Billing API architecture
summary: A pnpm workspace with an HTTP API and a queue worker over a shared package; both read and write the same Postgres schema.
keywords: [architecture, api, worker, billing]
tags: [ground-truth]
reviewEveryDays: 90
---
# Billing API architecture

- \`apps/api\`: the HTTP API (entry point \`apps/api/src/main.ts\`): invoices, payments and webhooks.
- \`apps/worker\`: the queue worker that retries failed payment webhooks.
- \`packages/shared\`: the database schema and the money helpers both apps use.

## Sources

- \`pnpm-workspace.yaml\`
- \`apps/api/src/main.ts\`
- \`apps/worker/src/queue.ts\`
`;

function initial(projectId: string): GroundTruth {
  if (projectId !== MOCK_GROUND_TRUTH_PROJECT) {
    const facts: ProjectFacts = {
      ...MOCK_FACTS,
      ref: { kind: "folder" },
      languages: [],
      typescript: null,
      packageManagers: [],
      workspaces: null,
      scripts: [],
      tools: [],
      ci: [],
      testLocations: [],
      toolConfigs: [],
    };
    return {
      projectId,
      facts,
      proposal: proposeGates(facts),
      fingerprint: "f0",
      scannedAt: AT,
      scanError: null,
      changes: null,
      survey: null,
      applied: { gates: null, protectedPaths: null },
      updatedAt: AT,
    };
  }
  return {
    projectId,
    facts: MOCK_FACTS,
    proposal: proposeGates(MOCK_FACTS),
    fingerprint: "f1",
    scannedAt: AT,
    scanError: null,
    changes: {
      at: AT,
      from: "1a2b3c4d5e6f",
      to: "4f9c2e1a7b3d",
      changes: [
        {
          kind: "changed",
          fact: "TypeScript",
          before: "5.9.3, declared ^5.9.0",
          after: "6.2.1, declared ~6.2.0",
        },
        {
          kind: "added",
          fact: "Tool @playwright/test (tests)",
          before: null,
          after: "playwright.config.ts",
        },
      ],
    },
    survey: {
      id: "survey-1",
      sessionId: "s-survey",
      provider: "claude",
      status: "done",
      trigger: "mode_switch",
      drafts: [{ kind: "architecture", slug: SURVEY_DRAFT_SLUGS.architecture }],
      reminders: 0,
      error: null,
      startedAt: "2026-11-30T09:01:00.000Z",
      finishedAt: "2026-11-30T09:09:00.000Z",
    },
    applied: { gates: null, protectedPaths: null },
    updatedAt: AT,
  };
}

const delay = <T>(value: T, ms = 120): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), ms));

/** The drafts the survey left in the mock's drafts folder, by project. */
export function mockSurveyDrafts(projectId: string): Record<string, string> {
  return projectId === MOCK_GROUND_TRUTH_PROJECT
    ? { [SURVEY_DRAFT_SLUGS.architecture]: MOCK_SURVEY_DRAFT }
    : {};
}

/** In-memory ground truth (§12.8); its drafts live in the mock context library's drafts. */
export function mockGroundTruthApi(context: ContextApi): GroundTruthApi {
  const records = new Map<string, GroundTruth>();
  const checks = new Map<string, string[]>();
  const protectedPaths = new Map<string, string[]>();
  const of = (id: string) => {
    let gt = records.get(id);
    if (!gt) {
      gt = initial(id);
      records.set(id, gt);
    }
    return gt;
  };
  const view = async (id: string): Promise<GroundTruthResponse> => {
    const drafts = await context.drafts(id);
    return delay({
      groundTruth: of(id),
      waitingDrafts: drafts.drafts.map((d) => d.slug).filter((s) => s.startsWith("ground-truth/")),
      currentChecks: checks.get(id) ?? [],
      currentProtectedPaths: protectedPaths.get(id) ?? [],
    });
  };
  const now = () => new Date().toISOString();
  return {
    view,
    scan: (id) => view(id),
    async apply(id, gateIds) {
      const gt = of(id);
      const have = checks.get(id) ?? [];
      const added = [];
      const skipped = [];
      for (const gateId of gateIds) {
        const gate = gt.proposal.gates.find((g) => g.id === gateId);
        if (!gate)
          throw new ApiRequestError(400, "gate_not_proposed", `No proposed gate ${gateId}`);
        if (have.includes(gate.command)) {
          skipped.push({ command: gate.command, reason: "Already one of the project's checks" });
          continue;
        }
        have.push(gate.command);
        added.push(gateAsCheck(gate));
      }
      checks.set(id, have);
      records.set(id, {
        ...gt,
        applied: { ...gt.applied, gates: { at: now(), commands: [...have] } },
      });
      return delay({ added, skipped, file: ".codefactory/project.json" });
    },
    async protectPaths(id, globs) {
      const next = [...new Set([...(protectedPaths.get(id) ?? []), ...globs])];
      protectedPaths.set(id, next);
      const gt = of(id);
      records.set(id, {
        ...gt,
        applied: { ...gt.applied, protectedPaths: { at: now(), globs: next } },
      });
      return view(id);
    },
    async survey(id) {
      const gt = of(id);
      if (gt.survey?.status === "running") {
        throw new ApiRequestError(
          409,
          "survey_running",
          "A survey of this project is already running",
        );
      }
      const survey = {
        id: `survey-${Date.now()}`,
        sessionId: null,
        provider: "fake",
        status: "running" as const,
        trigger: "button" as const,
        drafts: [],
        reminders: 0,
        error: null,
        startedAt: now(),
        finishedAt: null,
      };
      records.set(id, { ...gt, survey });
      // The mock surveyor finishes a moment later without new drafts.
      setTimeout(() => {
        const current = of(id);
        if (current.survey?.id !== survey.id || current.survey.status !== "running") return;
        records.set(id, { ...current, survey: { ...survey, status: "done", finishedAt: now() } });
      }, 4000);
      return view(id);
    },
    async stopSurvey(id) {
      const gt = of(id);
      if (gt.survey?.status !== "running") {
        throw new ApiRequestError(409, "survey_not_running", "No survey is running");
      }
      records.set(id, { ...gt, survey: { ...gt.survey, status: "stopped", finishedAt: now() } });
      return view(id);
    },
  };
}
