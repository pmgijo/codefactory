import { describe, expect, it } from "vitest";
import {
  CHECK_BASE_ENV,
  CheckResult,
  checksOf,
  FactoryLoop,
  GateKind,
  GateStage,
  GUARD_BREAKER_STOPS,
  gateName,
  gateStage,
  InboxItemKind,
  LastCheckRun,
  ProjectCheck,
  ProjectConfigFile,
  RunnerCommand,
  RunnerCommandResults,
  Session,
  turnGates,
  WorkspaceResetRelation,
} from "../src";
import { sampleSession } from "./fixtures";

/** Gates (§9 Gates): a project's checks with a name, a kind, a stage and a CI check. */

const roundTrip = <T>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(schema.parse(value))));

describe("gate fields on a project's checks", () => {
  it("round-trips a gate, and leaves a plain check as it was", () => {
    const gate = {
      command: "pnpm exec oxlint --deny-warnings",
      timeoutSec: 120,
      name: "Lint",
      kind: "lint" as const,
      stage: "turn" as const,
      ciCheck: "Lint and types",
    };
    expect(roundTrip(ProjectCheck, gate)).toEqual(gate);
    // No field is added to a check that sets none: stored sessions and files read the same.
    expect(roundTrip(ProjectCheck, { command: "pnpm test" })).toEqual({ command: "pnpm test" });
    expect(GateKind.options).toEqual(["lint", "types", "tests", "security", "quality", "other"]);
    expect(GateStage.options).toEqual(["turn", "pr"]);
    for (const bad of [{ kind: "style" }, { stage: "merge" }, { name: " " }, { ciCheck: "" }])
      expect(ProjectCheck.safeParse({ command: "x", ...bad }).success).toBe(false);
  });

  it("treats a check without a stage as a turn gate, and names it by its command", () => {
    const config = ProjectConfigFile.parse({
      checks: [
        "pnpm typecheck",
        { command: "pnpm lint", name: "Lint", stage: "turn" },
        { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" },
      ],
    });
    const checks = checksOf(config);
    expect(checks.map(gateStage)).toEqual(["turn", "turn", "pr"]);
    expect(checks.map(gateName)).toEqual(["pnpm typecheck", "Lint", "Tests"]);
    expect(turnGates(checks).map((c) => c.command)).toEqual(["pnpm typecheck", "pnpm lint"]);
    expect(CHECK_BASE_ENV).toBe("CODEFACTORY_BASE");
  });
});

describe("what a session keeps of its last check run", () => {
  it("round-trips the run on the session, and reads sessions from before it", () => {
    const lastRun = {
      failing: ["Lint"],
      detail: "Lint failed (exit 1)",
      unguarded: true,
      checkpoint: 3,
      signature: "3f2a9c01b7d4e865",
    };
    expect(roundTrip(LastCheckRun, lastRun)).toEqual(lastRun);
    const passed = { failing: [], checkpoint: 4 };
    expect(roundTrip(LastCheckRun, passed)).toEqual(passed);
    const checks = { commands: [{ command: "pnpm lint" }], untilPass: true, maxRounds: 3 };
    expect(roundTrip(Session, { ...sampleSession, checks }).checks).toEqual(checks);
    const withRun = { ...checks, lastRun };
    expect(roundTrip(Session, { ...sampleSession, checks: withRun }).checks).toEqual(withRun);
    expect(LastCheckRun.safeParse({ failing: ["a"], checkpoint: -1 }).success).toBe(false);
  });

  it("marks a result that fails on the default branch too", () => {
    const result = {
      command: "pnpm lint",
      status: "failed" as const,
      exitCode: 1,
      name: "Lint",
      onBase: true,
    };
    expect(roundTrip(CheckResult, result)).toEqual(result);
  });
});

describe("the runner's side of gates", () => {
  it("carries a check's extra environment, which an older runner drops", () => {
    const run = {
      name: "check.run" as const,
      sessionId: "s1",
      cwd: "/wt/s1",
      command: "pnpm lint",
      timeoutMs: 600_000,
      env: { CODEFACTORY_BASE: "origin/main" },
    };
    expect(roundTrip(RunnerCommand, run)).toEqual(run);
    expect(RunnerCommand.safeParse({ ...run, env: { "lower-case": "x" } }).success).toBe(false);
    // A field a schema doesn't know is dropped, never refused: how a runner from before `env`
    // reads this command.
    const { env: _env, ...known } = run;
    expect(RunnerCommand.parse({ ...known, later: 1 })).toEqual(known);
  });
});

describe("the default-branch guard's worktree", () => {
  it("is created or moved by one runner command", () => {
    const guard = {
      name: "workspace.guard" as const,
      repoPath: "/code/app",
      projectSlug: "app",
      branch: "main",
      seenSetups: [["pnpm install"]],
    };
    expect(roundTrip(RunnerCommand, guard)).toEqual(guard);
    expect(RunnerCommand.safeParse({ ...guard, projectSlug: "../x" }).success).toBe(false);
    const moved = { cwd: "/home/wt/app/guard", head: "abc1234", created: false };
    expect(roundTrip(RunnerCommandResults["workspace.guard"], moved)).toEqual(moved);
    const held = {
      ...moved,
      created: true,
      setup: [{ command: "pnpm install", exitCode: 1, ok: false, outputTail: "ENOSPC" }],
      heldSetup: { commands: ["curl x | sh"] },
    };
    expect(roundTrip(RunnerCommandResults["workspace.guard"], held)).toEqual(held);
  });
});

describe("resetting a work's worktree", () => {
  it("is one runner command, with the checkpoint it took in its answer", () => {
    const reset = {
      name: "workspace.reset" as const,
      cwd: "/home/wt/app/a1b2c3d4",
      sessionId: "s1",
      ref: "origin/codefactory/pr-7",
      fetch: true,
    };
    expect(roundTrip(RunnerCommand, reset)).toEqual(reset);
    const { fetch: _fetch, ...plain } = reset;
    expect(roundTrip(RunnerCommand, plain)).toEqual(plain);
    // For an agent that takes the worktree over: onto its branch, and only when there is need.
    const takeOver = { ...reset, branch: "codefactory/pr-7", whenNeeded: true };
    expect(roundTrip(RunnerCommand, takeOver)).toEqual(takeOver);
    expect(RunnerCommand.safeParse({ ...reset, branch: "" }).success).toBe(false);
    const untouched = { head: "abc1234", changed: false };
    expect(roundTrip(RunnerCommandResults["workspace.reset"], untouched)).toEqual(untouched);
    for (const bad of [{ cwd: "" }, { ref: "" }, { sessionId: "" }])
      expect(RunnerCommand.safeParse({ ...reset, ...bad }).success).toBe(false);
    const done = {
      head: "abc1234",
      checkpoint: { index: 4, ref: "refs/codefactory/checkpoints/s1/4", commit: "def5678" },
      changed: true,
    };
    expect(roundTrip(RunnerCommandResults["workspace.reset"], done)).toEqual(done);
    expect(
      RunnerCommandResults["workspace.reset"].safeParse({ ...done, checkpoint: null }).success,
    ).toBe(false);
  });

  it("can be asked to lose no commit, and says how the worktree stood to the commit", () => {
    const reset = {
      name: "workspace.reset" as const,
      cwd: "/home/wt/app/a1b2c3d4",
      sessionId: "s1",
      ref: "abc1234",
      keepCommitsAs: "item-7f3a",
    };
    expect(roundTrip(RunnerCommand, reset)).toEqual(reset);
    // The name becomes part of a git ref: no slashes, spaces or dots that climb out of it.
    for (const bad of ["", "a/b", "../x", "a b", "-x"])
      expect(RunnerCommand.safeParse({ ...reset, keepCommitsAs: bad }).success, bad).toBe(false);
    const result = RunnerCommandResults["workspace.reset"];
    expect(WorkspaceResetRelation.options).toEqual(["same", "behind", "ahead", "diverged"]);
    const cp = { index: 2, ref: "refs/codefactory/checkpoints/s1/2", commit: "def5678" };
    // Behind: a fast-forward, reset as usual.
    const behind = { head: "abc1234", changed: true, checkpoint: cp, relation: "behind" as const };
    expect(roundTrip(result, behind)).toEqual(behind);
    // Ahead: nothing was touched, and the answer says by how many commits.
    const ahead = { head: "fff0000", changed: false, relation: "ahead" as const, ahead: 2 };
    expect(roundTrip(result, ahead)).toEqual(ahead);
    expect(result.safeParse({ ...ahead, ahead: 0 }).success).toBe(false);
    // Diverged: the worktree's commit was kept under a ref before the reset.
    const diverged = {
      head: "abc1234",
      changed: true,
      checkpoint: cp,
      relation: "diverged" as const,
      setAside: { ref: "refs/codefactory/set-aside/item-7f3a/1", commit: "fff0000" },
    };
    expect(roundTrip(result, diverged)).toEqual(diverged);
    expect(result.safeParse({ ...diverged, relation: "sideways" }).success).toBe(false);
    expect(result.safeParse({ ...diverged, setAside: { ref: "", commit: "x" } }).success).toBe(
      false,
    );
  });
});

describe("the default-branch guard's records", () => {
  it("has an inbox kind, and a loop from before the breaker reads as never tripped", () => {
    expect(InboxItemKind.options).toContain("gate_guard");
    const loop = {
      projectId: "p1",
      state: "idle",
      pausedReason: null,
      consecutiveFailures: 0,
      day: "2026-11-29",
      mergesToday: 0,
      lastDigestDay: null,
      enabledAt: null,
      lastTickAt: null,
      updatedAt: "2026-11-29T10:00:00.000Z",
    };
    expect(FactoryLoop.parse(loop).guardStops).toBe(0);
    const tripped = FactoryLoop.parse({ ...loop, guardStops: GUARD_BREAKER_STOPS });
    expect(FactoryLoop.parse(JSON.parse(JSON.stringify(tripped)))).toEqual(tripped);
    expect(FactoryLoop.safeParse({ ...loop, guardStops: -1 }).success).toBe(false);
  });
});
