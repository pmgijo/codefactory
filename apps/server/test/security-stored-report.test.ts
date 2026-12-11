import type {
  AutomationRun,
  FactoryItemStage,
  Project,
  SecurityFinding,
  SecurityReport,
  Session,
} from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { newFindingResults } from "../src/services/factory/findings-history";
import { MemorySecretStore } from "../src/services/secrets";
import { SecurityService } from "../src/services/security/service";
import { SecurityStore } from "../src/services/security/store";
import { securityWork } from "../src/services/security/work";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";

/**
 * The Security tab works from the last report CodeFactory read (`security_reports`): the tools
 * are read again only on Refresh, when the Automated Workflow finds the report old, or under
 * other links; and it shows which findings agents work on (`securityWork`).
 */

let env: FactoryEnv;
let clock: number;
let links: Project["security"];
beforeEach(() => {
  env = createFactoryEnv();
  clock = Date.parse("2026-12-06T10:00:00.000Z");
  links = { wiz: { repository: "acme/api", projectId: "" } };
});
afterEach(() => env.close());

function service() {
  return new SecurityService({
    // Nothing set up: reading needs no network, and each read is stamped with the clock.
    settings: () => ({
      snyk: { region: "us", orgId: "" },
      wiz: { apiUrl: "", authUrl: "", clientId: "" },
      sonar: { url: "", organization: "" },
    }),
    secrets: new MemorySecretStore(),
    projects: { get: () => ({ id: "p1", kind: "local", security: links }) as unknown as Project },
    startSession: async () => ({ status: "started", sessionId: "s-1" }) as never,
    now: () => new Date(clock),
    store: new SecurityStore(env.db.db),
  });
}

describe("the stored report", () => {
  it("is read once and kept, across a restart, until Refresh or the factory finds it old", async () => {
    const first = await service().report("p1");
    clock += 60 * 60_000;
    // Another service on the same database: a restart keeps the report.
    expect((await service().report("p1")).fetchedAt).toBe(first.fetchedAt);
    // The factory reads again once the report is older than its refresh.
    expect((await service().report("p1", { maxAgeMs: 2 * 60 * 60_000 })).fetchedAt).toBe(
      first.fetchedAt,
    );
    const old = await service().report("p1", { maxAgeMs: 30 * 60_000 });
    expect(old.fetchedAt).not.toBe(first.fetchedAt);
    clock += 60_000;
    // Refresh reads now.
    const fresh = await service().report("p1", { fresh: true });
    expect(fresh.fetchedAt).toBe(new Date(clock).toISOString());
    expect((await service().report("p1")).fetchedAt).toBe(fresh.fetchedAt);
  });

  it("is read again when the project is linked differently", async () => {
    const first = await service().report("p1");
    clock += 60_000;
    links = { snyk: { targets: [{ id: "t", name: "acme/api" }] } };
    expect((await service().report("p1")).fetchedAt).not.toBe(first.fetchedAt);
  });
});

const finding = (id: string): SecurityFinding => ({
  source: "snyk",
  id,
  title: `Finding ${id}`,
  severity: "high",
  kind: "dependency",
  package: { name: `pkg-${id}`, version: "1.0.0" },
  fix: null,
  refs: [],
  file: null,
  line: null,
  url: null,
  where: null,
  introducedAt: null,
});

const reportOf = (findings: SecurityFinding[]): SecurityReport => ({
  fetchedAt: new Date(clock).toISOString(),
  sources: [{ source: "snyk", state: "ok", error: null, findings, total: findings.length }],
});

function batch(findings: SecurityFinding[], stage: FactoryItemStage, daysAgo = 0) {
  return env.factory.ctx.store.createItem({
    projectId: env.project.id,
    workKey: `snyk:${Math.random()}`,
    title: "Snyk: batch",
    summary: "",
    source: "snyk",
    stage,
    type: "bug",
    builderSessionId: "builder-1",
    findings: findings.map((f) => ({ source: f.source, id: f.id })),
    findingResults: newFindingResults(findings),
    finishedAt: new Date(env.factory.ctx.now().getTime() - daysAgo * 86_400_000).toISOString(),
  });
}

describe("which findings agents work on", () => {
  const session = (id: string, over: Partial<Session> = {}) =>
    ({ id, title: `Session ${id}`, status: "running", pr: null, ...over }) as Session;

  it("names the batch, the fix session or the automation that has each finding", () => {
    const [a, b, c, d, e, gone] = ["a", "b", "c", "d", "e", "gone"].map(finding);
    if (!a || !b || !c || !d || !e || !gone) throw new Error("findings");
    const building = batch([a], "building");
    const merged = batch([b, gone], "merged", 1);
    const run = {
      projectId: env.project.id,
      sessionId: "auto-1",
      purpose: "Fix Snyk issues",
      findings: [{ source: "snyk", id: "c" }],
    } as AutomationRun;
    const sessions = new Map([
      ["fix-1", session("fix-1")],
      ["fix-2", session("fix-2", { status: "idle", archivedAt: "2026-12-06T09:00:00.000Z" })],
    ]);
    const work = securityWork(
      env.project.id,
      reportOf([a, b, c, d, e]),
      {
        items: env.factory.ctx.store.items(env.project.id),
        runs: [run],
        fixes: [
          {
            sessionId: "fix-1",
            projectId: env.project.id,
            findings: [{ source: "snyk", id: "d" }],
            startedAt: "2026-12-06T09:00:00.000Z",
          },
          // Archived: no longer at it.
          {
            sessionId: "fix-2",
            projectId: env.project.id,
            findings: [{ source: "snyk", id: "e" }],
            startedAt: "2026-12-06T09:00:00.000Z",
          },
        ],
        session: (id) => sessions.get(id),
      },
      env.factory.ctx.now(),
    );
    const byId = Object.fromEntries(work.map((w) => [w.id, [w.state, w.itemId, w.sessionId]]));
    expect(byId).toEqual({
      a: ["fixing", building.id, "builder-1"],
      b: ["waiting_scan", merged.id, "builder-1"],
      c: ["fix_session", null, "auto-1"],
      d: ["fix_session", null, "fix-1"],
    });
  });

  it("puts a batch at work before a fix session on the same finding", () => {
    const a = finding("a");
    batch([a], "verifying");
    const work = securityWork(
      env.project.id,
      reportOf([a]),
      {
        items: env.factory.ctx.store.items(env.project.id),
        runs: [],
        fixes: [
          {
            sessionId: "fix-1",
            projectId: env.project.id,
            findings: [{ source: "snyk", id: "a" }],
            startedAt: "2026-12-06T09:00:00.000Z",
          },
        ],
        session: () => ({ id: "fix-1", status: "running", pr: null, title: null }) as Session,
      },
      env.factory.ctx.now(),
    );
    expect(work.map((w) => w.state)).toEqual(["fixing"]);
  });
});
