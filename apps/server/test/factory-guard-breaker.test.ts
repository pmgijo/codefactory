import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectCheck, SessionChecks } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  GUARD_PROBE_MS,
  gateRedInboxId,
  guardDownInboxId,
} from "../src/services/factory/guard-state";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * The default-branch guard in the factory (§10.1): a gate red on the default branch reaches no
 * builder and fails no work; a guard that can't run says so once, and after two builds in a row
 * stop on gates nobody could check, the breaker keeps new builds from starting.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, later, enable, backlogItem } = factorySteps(() => env);

const LINT: ProjectCheck = { command: "pnpm lint", name: "Lint" };
const GATES: SessionChecks = { commands: [LINT], untilPass: true, maxRounds: 3 };

/** The guard's worktree: ready, and `exit` is how the gate ends there. */
function guardWorks(exit: number) {
  env.runnerAnswers["workspace.guard"] = () => ({
    cwd: `${env.dir}/wt/app/guard`,
    head: env.gh.main.sha,
    created: false,
  });
  env.runnerAnswers["check.run"] = () => ({
    exitCode: exit,
    timedOut: false,
    cancelled: false,
    durationMs: 5,
    output: "",
    truncated: false,
  });
}
/** The guard can't prepare its worktree: its setup fails. */
function guardFails() {
  env.runnerAnswers["workspace.guard"] = () => ({
    cwd: `${env.dir}/wt/app/guard`,
    head: env.gh.main.sha,
    created: true,
    setup: [{ command: "pnpm install", exitCode: 1, ok: false, outputTail: "ENOSPC" }],
  });
}

/** A builder at work on issue `n`, with turn gates on its session. */
async function building(n: number) {
  const { id } = backlogItem(`Feature ${n}`, n);
  await tick();
  const builder = item(id).builderSessionId as string;
  env.repo.update(builder, (s) => ({ ...s, checks: GATES }));
  return { id, builder };
}

/** The builder's gates fail at the cap, as the checks loop leaves it after asking the guard. */
async function capsOut(builder: string) {
  const base = await env.factory.gateBaseline(env.repo.get(builder), [LINT]);
  const own = base?.onBase.includes(LINT.command) ? [] : ["Lint"];
  env.repo.update(builder, (s) => ({
    ...s,
    status: "idle",
    checks: {
      ...GATES,
      round: 3,
      ...(own.length > 0 ? { capReached: true } : {}),
      lastRun: {
        failing: own,
        ...(own.length > 0 ? { detail: "Lint failed (exit 1)" } : {}),
        ...(base?.unguarded ? { unguarded: true } : {}),
      },
    },
  }));
  return base;
}

const loop = () => env.factory.data.loopOrNew(env.project.id);
const inbox = (id: string) => env.inbox.find(id);

describe("a guard that can't run", () => {
  it("still sends the failures to the builder, and says why once", async () => {
    env = createFactoryEnv();
    await enable();
    guardFails();
    const first = await building(3);
    expect(await capsOut(first.builder)).toEqual({ onBase: [], unguarded: true });
    const down = inbox(guardDownInboxId(env.project.id));
    expect(down).toMatchObject({ status: "open", kind: "gate_guard", priority: "high" });
    expect(down?.body).toContain("setup failed there (`pnpm install`)");
    // A second builder failing meanwhile raises no second item: the one item stays as it was.
    const itemsBefore = env.inbox.list({}).filter((i) => i.kind === "gate_guard").length;
    await env.factory.gateBaseline(env.repo.get(first.builder), [LINT]);
    await env.factory.gateBaseline(env.repo.get(first.builder), [LINT]);
    expect(env.inbox.list({}).filter((i) => i.kind === "gate_guard")).toHaveLength(itemsBefore);
    expect(inbox(guardDownInboxId(env.project.id))?.updatedAt).toBe(down?.updatedAt);
  });

  it("stops an item at the cap as an infrastructure failure that counts toward no pause", async () => {
    env = createFactoryEnv();
    await enable();
    guardFails();
    const { id, builder } = await building(3);
    await capsOut(builder);
    await tick();
    expect(item(id)).toMatchObject({ stage: "failed", failureKind: "infrastructure" });
    expect(item(id).reason).toContain("The default branch couldn't be checked");
    expect(loop()).toMatchObject({ consecutiveFailures: 0, guardStops: 1 });
    // It isn't put back while the guard is down: its builder would spend more rounds blind.
    await tick();
    await tick();
    expect(item(id).stage).toBe("failed");
  });
});

describe("a default branch that moves while it is read", () => {
  it("is read again for its new head, and raises nothing", async () => {
    env = createFactoryEnv();
    await enable();
    guardWorks(1);
    const { builder } = await building(3);
    // The worktree is one head ahead of what GitHub last said: the branch moved meanwhile.
    const newer = "feedbeef";
    env.runnerAnswers["workspace.guard"] = () => {
      env.gh.main.sha = newer;
      return { cwd: `${env.dir}/wt/app/guard`, head: newer, created: false };
    };
    const base = await env.factory.gateBaseline(env.repo.get(builder), [LINT]);
    // The second ask found the new head's reading: red there, so not the builder's.
    expect(base).toEqual({ onBase: ["pnpm lint"], unguarded: false });
    expect(inbox(guardDownInboxId(env.project.id))).toBeUndefined();
  });
});

describe("the breaker", () => {
  /** Two builds in a row stop at the cap while the guard can't run. */
  async function tripped() {
    env = createFactoryEnv({ limits: { maxConcurrentSessions: 3 } });
    await enable();
    guardFails();
    const a = await building(3);
    const b = await building(4);
    await capsOut(a.builder);
    await capsOut(b.builder);
    await tick();
    expect(loop().guardStops).toBe(2);
    return { a, b };
  }
  const builderStarts = (issue: number) =>
    env.starts.filter((s) => s.workKey === `issue:${issue}`).length;

  it("starts no new build after two unguarded stops in a row, and says why on the item", async () => {
    await tripped();
    const queued = backlogItem("Feature 5", 5);
    await tick();
    await tick();
    expect(item(queued.id)).toMatchObject({
      stage: "backlog",
      note: "Waiting: the gates can't be checked on the default branch (see the inbox)",
    });
    expect(builderStarts(5)).toBe(0);
    // The loop itself isn't paused: work in flight moves on.
    expect(loop().state).not.toBe("paused");
  });

  it("lets builds start again once a person clears the inbox item", async () => {
    await tripped();
    const queued = backlogItem("Feature 5", 5);
    await tick();
    expect(builderStarts(5)).toBe(0);
    const down = inbox(guardDownInboxId(env.project.id));
    if (!down) throw new Error("no inbox item");
    env.inbox.close(down, "dismissed", { by: "user" });
    await tick();
    expect(loop().guardStops).toBe(0);
    expect(item(queued.id).stage).toBe("building");
    expect(builderStarts(5)).toBe(1);
  });

  it("lets builds start again once the guard works, which the loop finds out by itself", async () => {
    await tripped();
    // The project still defines the gate the guard probes with.
    mkdirSync(join(env.project.path, ".codefactory"), { recursive: true });
    writeFileSync(
      join(env.project.path, ".codefactory", "project.json"),
      JSON.stringify({ checks: [LINT] }),
    );
    const queued = backlogItem("Feature 5", 5);
    await tick();
    expect(builderStarts(5)).toBe(0);
    // The cause is fixed. No build is running to notice, so the loop tries the guard itself,
    // every few minutes: not on the very next tick.
    guardWorks(0);
    await tick();
    expect(inbox(guardDownInboxId(env.project.id))?.status).toBe("open");
    later(GUARD_PROBE_MS + 1_000);
    await tick();
    expect(inbox(guardDownInboxId(env.project.id))?.status).toBe("resolved");
    expect(loop().guardStops).toBe(0);
    expect(item(queued.id).stage).toBe("building");
  });

  it("doesn't trip on one unguarded stop, and a guarded stop starts the count over", async () => {
    env = createFactoryEnv({
      limits: { maxConcurrentSessions: 3, pauseAfterConsecutiveFailures: 9 },
    });
    await enable();
    guardFails();
    const a = await building(3);
    await capsOut(a.builder);
    await tick();
    expect(loop().guardStops).toBe(1);
    const queued = backlogItem("Feature 5", 5);
    await tick();
    expect(item(queued.id).stage).toBe("building");
    // A build whose failure is its own (the guard read the branch as green) ends the run.
    guardWorks(0);
    await capsOut(item(queued.id).builderSessionId as string);
    await tick();
    expect(item(queued.id)).toMatchObject({ stage: "failed", failureKind: "checks" });
    expect(loop().guardStops).toBe(0);
  });
});

describe("a gate that fails on the default branch too", () => {
  it("reaches no builder, fails no item, counts toward no pause, and is named once", async () => {
    env = createFactoryEnv();
    await enable();
    guardWorks(1);
    const { id, builder } = await building(3);
    const base = await capsOut(builder);
    expect(base).toEqual({ onBase: ["pnpm lint"], unguarded: false });
    await tick();
    // Nothing of the builder's own failed: the item carries on, and no failure is counted.
    expect(item(id).stage).toBe("building");
    expect(loop().consecutiveFailures).toBe(0);
    const red = inbox(gateRedInboxId(env.project.id));
    expect(red).toMatchObject({ status: "open", kind: "gate_guard" });
    expect(red?.body).toContain("`Lint` fails on the default branch itself");
    expect(inbox(guardDownInboxId(env.project.id))).toBeUndefined();
  });

  it("closes the item only when the gates it names pass, not when a builder's other gates do", async () => {
    env = createFactoryEnv();
    await enable();
    const TEST: ProjectCheck = { command: "pnpm test", name: "Test" };
    const dir = join(env.project.path, ".codefactory");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "project.json"), JSON.stringify({ checks: [LINT, TEST] }));
    const red = (commands: string[], sha: string) => {
      env.gh.main.sha = sha;
      env.runnerAnswers["workspace.guard"] = () => ({
        cwd: `${env.dir}/wt/app/guard`,
        head: env.gh.main.sha,
        created: false,
      });
      env.runnerAnswers["check.run"] = (command) => ({
        exitCode: commands.includes((command as { command?: string }).command ?? "") ? 1 : 0,
        timedOut: false,
        cancelled: false,
        durationMs: 5,
        output: "",
        truncated: false,
      });
    };
    const { builder } = await building(3);
    // `test` is red on the default branch, and a builder that runs it is told so.
    red(["pnpm test"], "head-1");
    env.repo.update(builder, (s) => ({
      ...s,
      checks: { commands: [TEST], untilPass: true, maxRounds: 3 },
    }));
    await env.factory.gateBaseline(env.repo.get(builder), [TEST]);
    expect(inbox(gateRedInboxId(env.project.id))?.redGates).toEqual({
      commands: ["pnpm test"],
      head: "head-1",
    });
    // A builder that runs only `lint` reads lint, which is green: the item stays open.
    env.repo.update(builder, (s) => ({ ...s, checks: GATES }));
    const open = inbox(gateRedInboxId(env.project.id));
    await env.factory.gateBaseline(env.repo.get(builder), [LINT]);
    expect(inbox(gateRedInboxId(env.project.id))).toEqual(open);
    await env.factory.recheckGateRed(env.repo.get(builder));
    expect(inbox(gateRedInboxId(env.project.id))?.status).toBe("open");
    // `test` passes on a new head: now it closes.
    red([], "head-2");
    await env.factory.recheckGateRed(env.repo.get(builder));
    expect(inbox(gateRedInboxId(env.project.id))).toMatchObject({ status: "resolved" });
  });

  it("is the builder's own when it passes there: the item stops and counts", async () => {
    env = createFactoryEnv();
    await enable();
    guardWorks(0);
    const { id, builder } = await building(3);
    expect(await capsOut(builder)).toEqual({ onBase: [], unguarded: false });
    await tick();
    expect(item(id)).toMatchObject({ stage: "failed", failureKind: "checks" });
    expect(loop().consecutiveFailures).toBe(1);
    expect(inbox(gateRedInboxId(env.project.id))).toBeUndefined();
  });
});
