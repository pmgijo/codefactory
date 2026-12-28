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
import {
  intakeFindings,
  intakeFrom,
  nothingToTake,
  trustFindingsBatches,
} from "../src/services/factory/intake-security";
import { intakeStudioStories } from "../src/services/factory/intake-studio";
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
    expect(plain(at("software_factory", "studio"))).toEqual([false, false, undefined]);
    expect(intakeFrom({ ...project, factoryIntake: intake({ source: "studio" }) }).studio).toBe(
      true,
    );
    // The dark factory keeps the earlier intake whatever was picked.
    expect(plain(at("dark_factory", "snyk"))).toEqual([true, true, undefined]);
  });
});

describe("intake from Product Studio", () => {
  it("asks only for as many stories as could start soon", async () => {
    const asked: number[] = [];
    (env.factory.ctx as { studio?: unknown }).studio = {
      takeAccepted: async (_projectId: string, most: number) => void asked.push(most),
    };
    const limits = { ...project.factoryLimits, maxConcurrentSessions: 2 };
    const run = () => intakeStudioStories(env.factory.ctx, { ...project, factoryLimits: limits });
    const queue = (workKey: string) =>
      env.factory.ctx.store.createItem({
        projectId: project.id,
        workKey,
        title: workKey,
        summary: "",
        source: "studio",
        stage: "backlog",
      });
    await run();
    queue("studio:a");
    await run();
    queue("studio:b");
    await run();
    expect(asked).toEqual([2, 1]);
  });
});

describe("intake from a findings tool", () => {
  it("takes one batch from the picked tool only, typed and trusted, with no issue", async () => {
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
    // Snyk and SonarQube batches are trusted: auto-merge decides whether they merge by themselves.
    expect(item?.trust).toBe("trusted");
    expect(item?.note).not.toContain("a person merges");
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

  it("trusts SonarQube batches too, and leaves Wiz batches to a person", async () => {
    reports.sonar = report("sonar", [finding("sonar", "q1")]);
    reports.wiz = report("wiz", [finding("wiz", "w1")]);
    await tick(intake({ source: "sonar" }));
    await tick(intake({ source: "wiz" }));
    const trust = Object.fromEntries(items().map((i) => [i.source, i.trust]));
    expect(trust).toEqual({ sonar: "trusted", wiz: "admitted" });
    expect(items().find((i) => i.source === "wiz")?.note).toContain("a person merges");
  });

  it("trusts Snyk and SonarQube batches taken in before, while they are in flight", async () => {
    reports.snyk = report("snyk", [finding("snyk", "s1")]);
    reports.wiz = report("wiz", [finding("wiz", "w1")]);
    await tick();
    await tick(intake({ source: "wiz" }));
    const store = env.factory.ctx.store;
    // As older versions took them in.
    for (const item of items()) store.updateItem(item.id, (i) => ({ ...i, trust: "admitted" }));
    const snyk = items().find((i) => i.source === "snyk");
    const done = store.createItem({ ...(snyk as NonNullable<typeof snyk>), workKey: "snyk:done" });
    store.updateItem(done.id, (i) => ({ ...i, stage: "merged", trust: "admitted" }));

    expect(trustFindingsBatches(env.factory.ctx, project)).toBe(1);
    const trust = (key: string) => items().find((i) => i.workKey === key)?.trust;
    expect(trust(snyk?.workKey ?? "")).toBe("trusted");
    expect(trust("snyk:done")).toBe("admitted");
    expect(items().find((i) => i.source === "wiz")?.trust).toBe("admitted");
    // Once is enough: the next tick finds nothing to change.
    expect(trustFindingsBatches(env.factory.ctx, project)).toBe(0);
  });

  it("leaves out findings an automation run or a fix session holds", async () => {
    reports.snyk = report("snyk", [
      finding("snyk", "s1"),
      finding("snyk", "s2"),
      finding("snyk", "s3"),
    ]);
    const held = [
      { source: "snyk", id: "s1", holder: "session" },
      { source: "snyk", id: "s2", holder: "automation" },
      // The factory's own claims come from its items, not from this list.
      { source: "snyk", id: "s3", holder: "factory" },
    ];
    (env.factory.ctx as { security?: unknown }).security = {
      read: async (_projectId: string, source: SecuritySource) => reports[source] ?? null,
      claims: () => held,
    };
    await tick();
    expect(items().map((i) => i.findings.map((f) => f.id))).toEqual([["s3"]]);
    // With s3 now in that batch too, nothing is left, and the note says who holds the rest.
    env.factory.ctx.store.updateItem(items()[0]?.id ?? "", (i) => ({ ...i, stage: "building" }));
    await tick();
    expect(items()).toHaveLength(1);
    expect(env.factory.ctx.store.intakeNote(env.project.id)?.text).toBe(
      "All 3 open Snyk findings at high or above are already taken: 1 in batches in flight, 2 being fixed by an automation or a session",
    );
  });

  it("says why no new batch came in", async () => {
    const note = () => env.factory.ctx.store.intakeNote(env.project.id);
    // Not linked, then unreadable.
    reports.snyk = { ...report("snyk", []), state: "unlinked" };
    await tick();
    expect(note()).toMatchObject({ source: "snyk", took: false });
    expect(note()?.text).toBe("This project isn't linked to Snyk yet");
    reports.snyk = { ...report("snyk", []), state: "error", error: "401 Unauthorized" };
    await tick();
    expect(note()?.text).toBe("Couldn't read Snyk: 401 Unauthorized");
    // Nothing at the severity.
    reports.snyk = report("snyk", [finding("snyk", "s9", { severity: "low" })]);
    await tick();
    expect(note()?.text).toBe("No open Snyk findings at high or above (1 open in all)");
    // A batch is taken, then the next check waits for it to get an agent.
    reports.snyk = report("snyk", [finding("snyk", "s1"), finding("snyk", "s2")]);
    await tick();
    expect(note()).toMatchObject({ took: true, text: "Took a batch of 2 findings" });
    await tick();
    expect(note()?.text).toMatch(
      /^No new batch: "Snyk: Finding s1 \(and 1 more\)" is still waiting/,
    );
  });

  it("counts held findings by why, a failed batch included", () => {
    const now = new Date("2026-12-12T10:00:00.000Z");
    const held = (stage: string, ids: string[]) =>
      ({
        stage,
        finishedAt: "2026-12-10T10:00:00.000Z",
        updatedAt: "2026-12-10T10:00:00.000Z",
        findings: ids.map((id) => ({ source: "snyk", id })),
      }) as never;
    const read = { findings: ["a", "b", "c"].map((id) => finding("snyk", id)), total: 3 };
    expect(
      nothingToTake(
        "Snyk",
        read,
        { minSeverity: "high" },
        [held("building", ["a"]), held("failed", ["b", "c"])],
        now,
      ),
    ).toBe(
      "All 3 open Snyk findings at high or above are already taken: 1 in batches in flight, 2 in batches that failed (merged and failed batches hold theirs for 14 days)",
    );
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
