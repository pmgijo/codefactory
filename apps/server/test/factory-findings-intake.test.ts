import type {
  FactoryIntake,
  FactoryLoop,
  Project,
  SecurityFinding,
  SecuritySource,
  SecuritySourceReport,
} from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { retry } from "../src/services/factory/decisions";
import { intakeFindings, intakeFrom } from "../src/services/factory/intake-security";
import { builderPrompt } from "../src/services/factory/prompts";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";

/**
 * The Automated Workflow's one intake source (§10.1 Intake, `Project.factoryIntake`): a tick takes
 * work only from the source the person picked, and from Snyk, SonarQube or Wiz it takes one batch of
 * that tool's findings at a time, never mixed with another tool's, and never the same finding twice
 * while a batch holds it.
 */

const finding = (
  source: SecuritySource,
  id: string,
  over: Partial<SecurityFinding> = {},
): SecurityFinding => ({
  source,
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
  ...over,
});

let env: FactoryEnv;
let reports: Partial<Record<SecuritySource, SecuritySourceReport>>;
let project: Project;

const report = (source: SecuritySource, findings: SecurityFinding[]): SecuritySourceReport => ({
  source,
  state: "ok",
  error: null,
  findings,
  total: findings.length,
});

beforeEach(() => {
  env = createFactoryEnv();
  reports = {};
  (env.factory.ctx as { security?: unknown }).security = {
    read: async (_projectId: string, source: SecuritySource) => reports[source] ?? null,
  };
  project = { ...env.project, autonomyMode: "software_factory" };
});
afterEach(() => env.close());

const loop = () => ({ projectId: env.project.id }) as unknown as FactoryLoop;
const intake = (over: Partial<FactoryIntake> = {}): FactoryIntake => ({
  source: "snyk",
  minSeverity: "high",
  batchSize: 2,
  ...over,
});
const tick = (i: FactoryIntake = intake()) =>
  intakeFindings(env.factory.ctx, { ...project, factoryIntake: i }, loop(), i);
// Batches made in the same millisecond tie on their stamps, so they go in order of their first
// finding, then of when they were made.
const firstFinding = (i: { findings: { id: string }[] }) => i.findings[0]?.id ?? "";
const items = () =>
  env.factory.ctx.store
    .items(env.project.id)
    .sort(
      (a, b) =>
        firstFinding(a).localeCompare(firstFinding(b)) || a.createdAt.localeCompare(b.createdAt),
    );

describe("which intake a tick runs", () => {
  it("takes from the one picked source in the Automated Workflow only", () => {
    const at = (mode: Project["autonomyMode"], source?: FactoryIntake["source"]) =>
      intakeFrom({ ...project, autonomyMode: mode, factoryIntake: source && intake({ source }) });
    const plain = (f: ReturnType<typeof intakeFrom>) => [f.github, f.jira, f.findings?.source];
    expect(plain(at("software_factory"))).toEqual([true, true, undefined]);
    expect(plain(at("software_factory", "github"))).toEqual([true, false, undefined]);
    expect(plain(at("software_factory", "jira"))).toEqual([false, true, undefined]);
    expect(plain(at("software_factory", "sonar"))).toEqual([false, false, "sonar"]);
    // The dark factory keeps the earlier intake whatever was picked.
    expect(plain(at("dark_factory", "snyk"))).toEqual([true, true, undefined]);
  });
});

describe("intake from a findings tool", () => {
  it("takes one batch from the picked tool only, typed and admitted, with no issue", async () => {
    reports.snyk = report("snyk", [
      finding("snyk", "s1", { severity: "critical" }),
      finding("snyk", "s2"),
      finding("snyk", "s3", { severity: "low" }),
      finding("snyk", "s4"),
    ]);
    reports.sonar = report("sonar", [finding("sonar", "q1", { severity: "critical" })]);
    await tick();
    // A batch waits for an agent: no second one meanwhile.
    await tick();
    expect(items()).toHaveLength(1);
    const [item] = items();
    expect(item?.source).toBe("snyk");
    expect(item?.stage).toBe("backlog");
    expect(item?.type).toBe("bug");
    expect(item?.classification?.by).toBe("system");
    expect(item?.trust).toBe("admitted");
    expect(item?.issue).toBeNull();
    expect(item?.findings).toEqual([
      { source: "snyk", id: "s1" },
      { source: "snyk", id: "s2" },
    ]);
    expect(item?.title).toBe("Snyk: Finding s1 (and 1 more)");
    expect(item?.summary).toContain("reported by Snyk");
    expect(item?.summary).not.toContain("SonarQube");
  });

  it("starts a batch at the fix, with no Reproduce step, also when it is retried", async () => {
    reports.snyk = report("snyk", [finding("snyk", "s1")]);
    await tick();
    const [item] = items();
    if (!item) throw new Error("no batch");
    expect(item.investigation?.outcome).toBe("reproduced");
    const prompt = builderPrompt(item, "");
    expect(prompt).toContain("**Fix findings**");
    expect(prompt).toContain("## Findings");
    expect(prompt).not.toContain("**Reproduce**");
    expect(prompt).not.toContain("factory_report_reproduction");
    // It reports each finding by id, so later batches don't try the same fix again.
    expect(prompt).toContain("factory_report_scan_findings");
    expect(prompt).toContain("`s1`");
    expect(item.findingResults.map((r) => [r.id, r.outcome])).toEqual([["s1", "pending"]]);
    // A rebuild starts from the first step again: for a batch, that is still the fix.
    env.factory.ctx.store.updateItem(item.id, (i) => ({ ...i, stage: "failed" }));
    const again = retry(env.factory.ctx, env.project.id, item.id, "rebuild");
    expect(again.investigation?.outcome).toBe("reproduced");
    expect(builderPrompt(again, "")).toContain("**Fix findings**");
  });

  it("takes the next batch once the first is with an agent, leaving held findings out", async () => {
    reports.sonar = report("sonar", [
      finding("sonar", "q1"),
      finding("sonar", "q2"),
      finding("sonar", "q3"),
    ]);
    await tick(intake({ source: "sonar" }));
    const [first] = items();
    if (!first) throw new Error("no first batch");
    env.factory.ctx.store.updateItem(first.id, (i) => ({ ...i, stage: "building" }));
    await tick(intake({ source: "sonar" }));
    expect(items().map((i) => i.findings.map((f) => f.id))).toEqual([["q1", "q2"], ["q3"]]);
    // Everything open is held now: nothing more to take.
    const [, second] = items();
    if (!second) throw new Error("no second batch");
    env.factory.ctx.store.updateItem(second.id, (i) => ({ ...i, stage: "verifying" }));
    await tick(intake({ source: "sonar" }));
    expect(items()).toHaveLength(2);
  });

  it("keeps a merged batch's findings for the next scan, and a rejected one's until they change", async () => {
    reports.wiz = report("wiz", [finding("wiz", "w1"), finding("wiz", "w2")]);
    const wiz = intake({ source: "wiz", batchSize: 1 });
    await tick(wiz);
    const [first] = items();
    if (!first) throw new Error("no batch");
    const now = env.factory.ctx.now().toISOString();
    env.factory.ctx.store.updateItem(first.id, (i) => ({
      ...i,
      stage: "merged",
      finishedAt: now,
    }));
    await tick(wiz);
    const [, second] = items();
    expect(second?.findings).toEqual([{ source: "wiz", id: "w2" }]);
    if (!second) throw new Error("no second batch");
    env.factory.ctx.store.updateItem(second.id, (i) => ({
      ...i,
      stage: "rejected",
      finishedAt: now,
    }));
    // A person said no: not again while the tool reports it the same way.
    await tick(wiz);
    expect(items()).toHaveLength(2);
    // A fixed version appears: worth another try.
    reports.wiz = report("wiz", [
      finding("wiz", "w1"),
      finding("wiz", "w2", { fix: "Upgrade to 2.0.0" }),
    ]);
    await tick(wiz);
    expect(items()).toHaveLength(3);
    expect(items().at(-1)?.findings).toEqual([{ source: "wiz", id: "w2" }]);
  });

  it("leaves out findings a fix session or a security automation works on", async () => {
    reports.snyk = report("snyk", [finding("snyk", "s1"), finding("snyk", "s2")]);
    (env.factory.ctx.security as { inSessions?: unknown }).inSessions = () => new Set(["snyk:s1"]);
    await tick();
    const [item] = items();
    expect(item?.findings).toEqual([{ source: "snyk", id: "s2" }]);
    expect(item?.note).toContain("1 in a fix session");
  });

  it("takes nothing from a tool that isn't set up or can't be read", async () => {
    await tick();
    reports.snyk = { ...report("snyk", [finding("snyk", "s1")]), state: "error", error: "401" };
    await tick();
    reports.snyk = { ...report("snyk", []), state: "unlinked" };
    await tick();
    expect(items()).toEqual([]);
  });
});
