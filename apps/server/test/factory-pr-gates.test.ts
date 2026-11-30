import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GateResult, MergeCheck, ProjectCheck } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { reversePatches } from "../src/services/factory/diff-rules";
import {
  carriedResults,
  gateResult,
  gatesToRun,
  withGateResults,
} from "../src/services/factory/pr-gates";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";
import type { FakePr } from "./support/fake-factory-github";

/**
 * The `pr` gates of a factory item (§10.1, Gates on the pull request): run once per pushed head
 * in the work's worktree, before the review, with their results kept on the item per head.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const s = factorySteps(() => env);

const TESTS: ProjectCheck = { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" };
const BUILD: ProjectCheck = { command: "pnpm build", stage: "pr" };

/** What the runner was asked to run for the item's gates, in order. */
let ran: Array<{ command: string; cwd: string; sessionId: string }> = [];
/** Exit codes by command (default 0), and the commit the worktree is at (default: the PR's head). */
let exits: Record<string, number> = {};
let worktreeAt: string | null = null;
/** While set, every gate waits for it before it ends (`hold`). */
let held: Promise<void> | null = null;

/** Keep the gates running until the returned function is called. */
function hold(): () => void {
  let release = () => {};
  held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return () => {
    held = null;
    release();
  };
}

/** The project's own checks, and a runner that runs gates and reports the worktree's commit. */
function withGates(checks: ProjectCheck[]) {
  ran = [];
  exits = {};
  worktreeAt = null;
  held = null;
  mkdirSync(join(env.project.path, ".codefactory"), { recursive: true });
  writeFileSync(join(env.project.path, ".codefactory", "project.json"), JSON.stringify({ checks }));
  env.runnerAnswers["git.branches"] = () => {
    const head = worktreeAt ?? [...env.gh.prs.values()].at(-1)?.headSha ?? "none";
    return {
      current: "work",
      defaultBranch: "main",
      branches: [{ name: "work", remote: false, commit: head, upstream: null }],
    };
  };
  env.runnerAnswers["check.run"] = async (command) => {
    const c = command as unknown as { command: string; cwd: string; sessionId: string };
    ran.push({ command: c.command, cwd: c.cwd, sessionId: c.sessionId });
    // A test may hold a gate open, to look at the item while it runs.
    await held;
    return {
      exitCode: exits[c.command] ?? 0,
      timedOut: false,
      cancelled: false,
      durationMs: 1200,
      output: exits[c.command] ? "1 test failed" : "ok",
      truncated: false,
    };
  };
}

const checksOf = (id: string) =>
  Object.fromEntries(s.item(id).checks.map((c) => [c.name, c])) as Record<string, MergeCheck>;
const gateRuns = () => env.factory.ctx.gateRuns;
/** A verification pass, the gate run it started, and the pass that reads its results. */
async function pass() {
  await s.tick();
  await gateRuns().idle();
  await s.tick();
}

describe("pull request gates in the factory", () => {
  it("run once per head in the work's worktree, before the review", async () => {
    env = createFactoryEnv();
    s.enable();
    withGates([BUILD, TESTS]);
    const release = hold();
    // The pass that takes the item into verification starts its gates.
    const { id, pr, builder } = await s.verifying();
    await s.tick();
    // The gates are running: no reviewer starts on a tree a test run is writing to.
    expect(s.item(id).reviewerSessionId).toBeNull();
    expect(checksOf(id).gates).toMatchObject({ state: "pending", detail: "Running pnpm build" });
    expect(checksOf(id).test_results?.detail).toBe(
      "Waiting on the tests gate; the Test results heading no longer counts",
    );
    release();
    await gateRuns().idle();
    await s.tick();
    const worktree = env.repo.get(builder).cwd;
    expect(ran).toEqual([
      { command: "pnpm build", cwd: worktree, sessionId: `gates:${id}` },
      { command: "pnpm test", cwd: worktree, sessionId: `gates:${id}` },
    ]);
    expect(s.item(id).gates.map((g) => [g.command, g.head, g.status])).toEqual([
      ["pnpm build", pr.headSha, "passed"],
      ["pnpm test", pr.headSha, "passed"],
    ]);
    expect(checksOf(id).gates).toMatchObject({
      state: "pass",
      detail: "2 pull request gates passed",
    });
    expect(checksOf(id).test_results?.detail).toBe("The tests gate passed on the head");
    expect(s.item(id).reviewerSessionId).not.toBeNull();
    // Later passes run nothing more for this head.
    await pass();
    expect(ran).toHaveLength(2);
  });

  it("send a failing gate back to the builder without a review", async () => {
    env = createFactoryEnv();
    s.enable();
    withGates([TESTS]);
    exits = { "pnpm test": 1 };
    const { id, builder } = await s.verifying();
    await pass();
    expect(s.item(id)).toMatchObject({ stage: "building", attempts: 1, reviewerSessionId: null });
    expect(s.lastMessageTo(builder)).toContain(
      "gates: Tests failed (exit 1). Tests: 1 test failed",
    );
    expect(s.item(id).gates[0]).toMatchObject({ status: "failed", exitCode: 1 });
  });

  it("run again on a new head, and not while the builder is mid-turn", async () => {
    env = createFactoryEnv();
    s.enable();
    withGates([TESTS]);
    const { id, pr, builder } = await s.verifying();
    await pass();
    expect(ran).toHaveLength(1);
    // The builder pushes: the new head has no results, and waits for its turn to end.
    await env.setStatus(builder, "running");
    env.gh.push(pr, "head-2");
    await pass();
    expect(ran).toHaveLength(1);
    expect(checksOf(id).gates).toMatchObject({
      state: "pending",
      detail: "Waiting for the agent's turn to end",
    });
    await env.setStatus(builder, "idle");
    await pass();
    expect(ran).toHaveLength(2);
    expect(s.item(id).gates.map((g) => g.head)).toEqual(["head-2"]);
    expect(checksOf(id).gates?.state).toBe("pass");
  });

  it("record nothing when the worktree isn't at the pull request's head", async () => {
    env = createFactoryEnv();
    s.enable();
    withGates([TESTS]);
    // The agent committed more than it pushed: its tree isn't the head's.
    worktreeAt = "local-only";
    const { id, pr } = await s.verifying();
    await pass();
    expect(ran).toEqual([]);
    expect(s.item(id).gates).toEqual([]);
    expect(checksOf(id).gates).toMatchObject({ state: "pending" });
    expect(checksOf(id).gates?.detail).toContain(
      `The work's worktree is at local-o, not the pull request's head ${pr.headSha?.slice(0, 7)}`,
    );
    // No run starts on every tick while nothing changed.
    await pass();
    expect(ran).toEqual([]);
    expect(s.item(id).reviewerSessionId).toBeNull();
  });

  it("leave a gate that fails on the default branch too out of the failure", async () => {
    env = createFactoryEnv();
    s.enable();
    withGates([TESTS]);
    exits = { "pnpm test": 1 };
    // The guard's worktree: the gate fails there as well.
    env.runnerAnswers["workspace.guard"] = () => ({
      cwd: `${env.dir}/wt/app/guard`,
      head: env.gh.main.sha,
      created: false,
    });
    const { id } = await s.verifying();
    await pass();
    expect(s.item(id).gates[0]).toMatchObject({ status: "failed", onBase: true });
    expect(checksOf(id).gates).toMatchObject({
      state: "pass",
      detail: "1 pull request gate passed (Tests fails on the default branch too)",
    });
    expect(s.item(id)).toMatchObject({ stage: "verifying", attempts: 0 });
  });

  it("leave a project without pull request gates as it was", async () => {
    env = createFactoryEnv();
    s.enable();
    withGates([{ command: "pnpm lint" }]);
    const { id } = await s.verifying();
    await pass();
    expect(ran).toEqual([]);
    expect(checksOf(id).gates).toMatchObject({ state: "skipped" });
    expect(checksOf(id).diff_rules).toMatchObject({ state: "pass" });
    expect(checksOf(id).test_results?.detail).toBe("Test results in the PR description");
    expect(s.item(id).reviewerSessionId).not.toBeNull();
  });
});

describe("gate results per head", () => {
  const at = "2026-11-30T10:00:00.000Z";
  const result = (gate: ProjectCheck, head: string, exitCode = 0): GateResult =>
    gateResult(gate, head, { exitCode, timedOut: false, durationMs: 5, output: "" }, at);

  it("reads a run's answer as a result of the gate on that head", () => {
    const failed = { exitCode: 1, timedOut: false, durationMs: 9, output: "boom" };
    expect(gateResult(TESTS, "h1", failed, at)).toEqual({
      command: "pnpm test",
      name: "Tests",
      kind: "tests",
      source: "pr",
      head: "h1",
      status: "failed",
      exitCode: 1,
      durationMs: 9,
      outputTail: "boom",
      at,
    });
    const slow = { exitCode: null, timedOut: true, durationMs: 9, output: "" };
    expect(gateResult(BUILD, "h1", slow, at)).toMatchObject({
      kind: "other",
      status: "timed_out",
      exitCode: null,
    });
  });

  it("owes a head every gate it has no result for", () => {
    expect(gatesToRun([BUILD, TESTS], [])).toEqual([BUILD, TESTS]);
    expect(gatesToRun([BUILD, TESTS], [result(BUILD, "h1")])).toEqual([TESTS]);
    // The audit command's result is no result of a project gate, even for the same command.
    const audit = { ...result(BUILD, "h1"), source: "audit" as const };
    expect(gatesToRun([BUILD], [audit])).toEqual([BUILD]);
  });

  it("keeps the current head's results and replaces a gate's earlier one", () => {
    const old = [result(BUILD, "h1"), result(TESTS, "h1", 1)];
    const again = withGateResults(old, [result(TESTS, "h1")], ["h1"]);
    expect(again.map((r) => [r.command, r.status])).toEqual([
      ["pnpm build", "passed"],
      ["pnpm test", "passed"],
    ]);
    // A new head's results push the older head's out.
    const next = withGateResults(old, [result(TESTS, "h2")], ["h2"]);
    expect(next.map((r) => r.head)).toEqual(["h2"]);
  });

  it("carries results over to a head that only merged the default branch in", () => {
    const old = [result(BUILD, "h1"), result(TESTS, "h1")];
    const carried = carriedResults(old, "h1", "h2", at);
    expect(carried.map((r) => [r.command, r.head, r.carriedFrom])).toEqual([
      ["pnpm build", "h2", "h1"],
      ["pnpm test", "h2", "h1"],
    ]);
    // Carried once more, it still names the head it really ran on.
    expect(carriedResults(carried, "h2", "h3", at)[0]?.carriedFrom).toBe("h1");
    // A head that has results of its own takes none over.
    expect(carriedResults([...old, result(BUILD, "h2")], "h1", "h2", at)).toEqual([]);
  });
});

describe("gate results across an update with the default branch", () => {
  it("are carried over to the head update-branch makes, and the gates don't run again", async () => {
    env = createFactoryEnv({ limits: { mergePolicy: "strict" } });
    s.enable();
    withGates([TESTS]);
    const { id, pr } = await s.verifying();
    await pass();
    const before = pr.headSha as string;
    expect(s.item(id).gates.map((g) => [g.command, g.head, g.status])).toEqual([
      ["pnpm test", before, "passed"],
    ]);
    expect(ran).toHaveLength(1);

    // Approved, but the default branch moved: the merge queue brings the PR up to date on
    // GitHub (no agent), which makes a new head that only merged the default branch in.
    env.gh.pushMain(["docs/notes.md"]);
    s.review(id);
    await s.tick();
    expect(env.gh.updates).toEqual([{ number: pr.ref.number, expectedHeadSha: before }]);
    const head = pr.headSha as string;
    expect(head).not.toBe(before);

    // The results of the head before it hold for the new one, each saying where it really ran.
    // The item keeps the head before it too, as it ran there.
    await pass();
    expect(s.item(id).gates.map((g) => [g.command, g.head, g.status, g.carriedFrom])).toEqual([
      ["pnpm test", before, "passed", undefined],
      ["pnpm test", head, "passed", before],
    ]);
    expect(checksOf(id).gates).toMatchObject({ state: "pass" });
    expect(checksOf(id).test_results?.detail).toBe("The tests gate passed on the head");
    expect(ran).toHaveLength(1);

    // CI passes on the new head: it merges, with no second gate run.
    pr.checks = "success";
    await pass();
    expect(env.gh.merges.map((m) => m.number)).toEqual([pr.ref.number]);
    expect(ran).toHaveLength(1);
  });
});

describe("a revert that isn't exactly the reverse of its merge", () => {
  it("has its lines read against the reverse: only what was added beyond it is found", async () => {
    env = createFactoryEnv();
    env.gh.revertsExact = false;
    s.enable();
    const { id } = await s.verifying();
    s.review(id);
    await s.tick();
    expect(s.item(id).stage).toBe("watching");
    const mergeSha = s.item(id).mergeSha as string;
    // The merge removed a suppression; reverting it puts that reviewed line back.
    const merged = [
      {
        path: "src/counter.ts",
        status: "modified" as const,
        patch: "@@ -5,3 +5,2 @@\n const a = 1;\n-// @ts-ignore\n const b: string = a;",
      },
    ];
    env.gh.mergeChanges.set(mergeSha, merged);
    env.gh.commitState.set(mergeSha, "failure");
    await s.tick();
    const revert = env.factory.data.items(env.project.id).find((i) => i.source === "revert");
    expect(revert).toMatchObject({ stage: "verifying", revertOf: id });
    const number = revert?.pr?.number as number;
    const revertPr = env.gh.prs.get(number) as FakePr;

    // Someone pushed to the revert: beside the reverse, it now adds a suppression of its own.
    const reverse = reversePatches(merged);
    env.gh.patches.set(number, [
      ...reverse,
      {
        path: "src/extra.ts",
        status: "modified",
        patch: "@@ -1,1 +1,2 @@\n const x = 1;\n+// @ts-nocheck",
      },
    ]);
    env.gh.push(revertPr, "revert-pushed", ["src/extra.ts"]);
    await s.tick();

    const rules = s.item(revert?.id as string).diffRules;
    expect(rules?.head).toBe("revert-pushed");
    expect(rules?.exactRevert).toBeFalsy();
    // The restored `@ts-ignore` was reviewed before; the added `@ts-nocheck` wasn't.
    expect(rules?.findings.map((f) => [f.rule, f.path, f.text])).toEqual([
      ["suppression", "src/extra.ts", "// @ts-nocheck"],
    ]);
    const check = checksOf(revert?.id as string).diff_rules;
    expect(check).toMatchObject({ state: "fail" });
    expect(check?.detail).toContain("src/extra.ts");
    expect(env.gh.merges.map((m) => m.number)).not.toContain(number);
  });
});
