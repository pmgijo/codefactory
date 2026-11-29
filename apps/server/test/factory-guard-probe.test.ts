import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectCheck, SessionChecks } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { RunnerCommandError } from "../src/runner/client";
import {
  GUARD_PROBE_BACKOFF_MS,
  guardDownInboxId,
  probeDelayMs,
  probeDue,
} from "../src/services/factory/guard-state";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * When the loop tries a guard that is down again (§10.1): only when the default branch has a new
 * head or setup failed last time, backing off 5, 15, then 60 minutes, and through the CI check
 * when a gate names one.
 */

let env: FactoryEnv;
/** The guard's commands the runner was sent, in order. */
let guardCalls: string[] = [];
afterEach(() => {
  guardCalls = [];
  return env?.close();
});
const { item, tick, later, enable, backlogItem } = factorySteps(() => env);

const LINT: ProjectCheck = { command: "pnpm lint", name: "Lint" };
const GATES: SessionChecks = { commands: [LINT], untilPass: true, maxRounds: 3 };
const MIN = 60_000;

/** The guard can't prepare its worktree: its setup fails. */
function guardFails() {
  env.runnerAnswers["workspace.guard"] = () => {
    guardCalls.push("workspace.guard");
    return {
      cwd: `${env.dir}/wt/app/guard`,
      head: env.gh.main.sha,
      created: true,
      setup: [{ command: "pnpm install", exitCode: 1, ok: false, outputTail: "ENOSPC" }],
    };
  };
}

/** The project's own checks, which the probe picks its gate from. */
function projectChecks(checks: ProjectCheck[]) {
  mkdirSync(join(env.project.path, ".codefactory"), { recursive: true });
  writeFileSync(join(env.project.path, ".codefactory", "project.json"), JSON.stringify({ checks }));
}

/** A builder on issue `n` whose gates fail at the cap while the guard can't run. */
async function capsOutUnguarded(n: number) {
  const { id } = backlogItem(`Feature ${n}`, n);
  await tick();
  const builder = item(id).builderSessionId as string;
  env.repo.update(builder, (s) => ({ ...s, checks: GATES }));
  const base = await env.factory.gateBaseline(env.repo.get(builder), [LINT]);
  env.repo.update(builder, (s) => ({
    ...s,
    status: "idle",
    checks: {
      ...GATES,
      round: 3,
      capReached: true,
      lastRun: {
        failing: ["Lint"],
        detail: "Lint failed (exit 1)",
        ...(base?.unguarded ? { unguarded: true } : {}),
      },
    },
  }));
}

const loop = () => env.factory.data.loopOrNew(env.project.id);
const prepares = () => guardCalls.filter((name) => name === "workspace.guard").length;
const downItem = () => env.inbox.find(guardDownInboxId(env.project.id));

/**
 * Two builds in a row stopped unguarded: the breaker holds. The builders' own failed reads are
 * the first failure, so the tick that counts the stops doesn't try the guard again.
 */
async function tripped(checks: ProjectCheck[] = [LINT]) {
  env = createFactoryEnv({ limits: { maxConcurrentSessions: 3 } });
  await enable();
  projectChecks(checks);
  guardFails();
  await capsOutUnguarded(3);
  await capsOutUnguarded(4);
  await tick();
  expect(loop().guardStops).toBe(2);
}

describe("probing a guard that is down", () => {
  it("backs off 5, 15, then 60 minutes while setup keeps failing", async () => {
    await tripped();
    // Only the two builders' reads so far: no tick has tried the guard again.
    let probes = prepares();
    expect(probes).toBe(2);
    await tick();
    expect(prepares()).toBe(probes);
    const waits = [...GUARD_PROBE_BACKOFF_MS, GUARD_PROBE_BACKOFF_MS[2]];
    expect(waits.map((ms) => ms / MIN)).toEqual([5, 15, 60, 60]);
    for (const wait of waits) {
      later(wait - MIN);
      await tick();
      expect(prepares()).toBe(probes);
      later(MIN + 1_000);
      await tick();
      probes += 1;
      expect(prepares()).toBe(probes);
    }
    expect(downItem()?.status).toBe("open");
  });

  it("tries a guard that is down for another reason only on a new head", async () => {
    await tripped();
    // The runner refuses the command (it is from an earlier version): no setup failure.
    env.runnerAnswers["workspace.guard"] = () => {
      guardCalls.push("workspace.guard");
      throw new RunnerCommandError("bad_request", "refused");
    };
    // The probe after the first backoff (setup had failed before) finds that cause.
    later(GUARD_PROBE_BACKOFF_MS[0] + 1_000);
    await tick();
    const probes = prepares();
    // Hours later, on the same head: nothing could have changed, so nothing is tried.
    later(3 * 60 * MIN);
    await tick();
    await tick();
    expect(prepares()).toBe(probes);
    // The default branch has a new head: worth one more try.
    env.gh.main.sha = "feedbeef";
    await tick();
    expect(prepares()).toBe(probes + 1);
  });

  it("probes with a gate that names a CI check, and runs nothing locally", async () => {
    await tripped([LINT, { command: "pnpm test", name: "Tests", ciCheck: "test" }]);
    env.gh.main.passed = ["test"];
    const before = guardCalls.length;
    later(GUARD_PROBE_BACKOFF_MS[0] + 1_000);
    await tick();
    // CI answered for the named check: the guard works, with no worktree and no local run.
    expect(guardCalls.length).toBe(before);
    expect(downItem()?.status).toBe("resolved");
    expect(loop().guardStops).toBe(0);
  });

  it("starts the backoff over after the guard has worked", async () => {
    await tripped();
    // Two failed probes: the next wait would be 60 minutes.
    later(GUARD_PROBE_BACKOFF_MS[0] + 1_000);
    await tick();
    later(GUARD_PROBE_BACKOFF_MS[1] + 1_000);
    await tick();
    expect(prepares()).toBe(4);
    // A person clears the item, and a tick sees the guard isn't down.
    const down = downItem();
    if (!down) throw new Error("no inbox item");
    env.inbox.close(down, "dismissed", { by: "user" });
    await tick();
    // Another build stops unguarded, which says it again: the guard is down anew.
    await capsOutUnguarded(6);
    await tick();
    expect(downItem()?.status).toBe("open");
    await tick();
    // The wait after that is 5 minutes, not the 60 the earlier outage had reached.
    const before = prepares();
    later(GUARD_PROBE_BACKOFF_MS[0] + 1_000);
    await tick();
    expect(prepares()).toBe(before + 1);
  });
});

describe("when a guard that is down is worth trying again", () => {
  const T = Date.parse("2026-11-29T10:00:00.000Z");
  const last = (patch: { head?: string | null; failures?: number; retry?: boolean }) => ({
    at: T,
    head: "abc1234",
    failures: 1,
    retry: false,
    ...patch,
  });

  it("waits 5, 15, then 60 minutes after each failed probe", () => {
    expect([1, 2, 3, 4, 9].map((n) => probeDelayMs(n) / MIN)).toEqual([5, 15, 60, 60, 60]);
  });

  it("tries at once the first time, and never before the backoff is over", () => {
    expect(probeDue(undefined, "abc1234", T)).toBe(true);
    // A new head and a setup failure both wait for the backoff.
    expect(probeDue(last({ retry: true }), "def5678", T + 4 * MIN)).toBe(false);
    expect(probeDue(last({ failures: 2 }), "def5678", T + 14 * MIN)).toBe(false);
  });

  it("tries again only on a new head, or after a setup failure", () => {
    const after = T + 5 * MIN;
    expect(probeDue(last({}), "abc1234", after)).toBe(false);
    expect(probeDue(last({}), "abc1234", T + 24 * 60 * MIN)).toBe(false);
    expect(probeDue(last({}), "def5678", after)).toBe(true);
    expect(probeDue(last({ retry: true }), "abc1234", after)).toBe(true);
    // A head that couldn't be read then, and can be now, counts as new.
    expect(probeDue(last({ head: null }), "abc1234", after)).toBe(true);
  });
});
