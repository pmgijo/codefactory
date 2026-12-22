import type { CheckRunData, SessionChecks } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { lastRunOf, ownFailures, unchangedVerdict } from "../src/services/sessions/gate-runs";
import { type ChecksEnv, createChecksEnv, fail, until, user, wait } from "./support/checks-env";

/**
 * Gates in the checks loop (§9 Gates), for every session with the loop on: only `turn` gates
 * run, a worktree unchanged since the last run has nothing new to check, and the owner of a
 * session's work can say no checks run after a turn.
 */

let c: ChecksEnv;
afterEach(async () => {
  await c.close();
});

const GATES: SessionChecks = {
  commands: [
    { command: "pnpm lint", name: "Lint", kind: "lint", stage: "turn" },
    { command: "pnpm typecheck" },
    { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" },
  ],
  untilPass: true,
  maxRounds: 3,
};

/** The runner has these checkpoints, and `changed` files differ from the one it is asked about. */
function checkpoints(env: ChecksEnv, indexes: () => number[], changed: () => string[]) {
  env.answers.set("checkpoint.list", () => ({
    checkpoints: indexes().map((index) => ({
      index,
      ref: `refs/codefactory/checkpoints/s/${index}`,
      commit: `c${index}`,
      createdAt: "2026-11-29T10:00:00.000Z",
    })),
  }));
  env.answers.set("checkpoint.diff", () => ({
    diff: "",
    files: changed().map((path) => ({ path, status: "modified", additions: 1, deletions: 0 })),
  }));
}
const none = () => [] as string[];

describe("turn gates in the checks loop", () => {
  it("runs the turn gates only, named on the card, with the base in their environment", async () => {
    c = createChecksEnv();
    const id = c.newSession(GATES);
    const first = c.turn(id, user("Add the feature"));
    await until(c.ended(id, first));
    expect(c.checkRuns()).toEqual(["pnpm lint", "pnpm typecheck"]);
    const data = c.card(id, first)?.data;
    expect(data?.checks.map((r) => r.name)).toEqual(["Lint", undefined]);
    const run = c.calls.find((r) => r.name === "check.run");
    expect(run).toMatchObject({ env: { CODEFACTORY_BASE: "main" } });
    expect(c.env.repo.get(id).checks?.lastRun).toEqual({ failing: [] });
  });

  it("runs nothing for a session whose checks are all for the pull request", async () => {
    c = createChecksEnv();
    const id = c.newSession({ ...GATES, commands: [{ command: "pnpm test", stage: "pr" }] });
    c.turn(id, user("Add the feature"));
    await wait(50);
    expect(c.checkRuns()).toEqual([]);
  });

  it("asks the owner of the work whether checks run after the turn", async () => {
    let building = false;
    c = createChecksEnv({ runsAfterTurn: () => building });
    const id = c.newSession(GATES);
    c.turn(id, user("Analyze it"));
    await wait(50);
    expect(c.checkRuns()).toEqual([]);
    building = true;
    const second = c.turn(id, user("Build it"));
    await until(c.ended(id, second));
    expect(c.checkRuns()).toEqual(["pnpm lint", "pnpm typecheck"]);
  });
});

describe("a worktree unchanged since the last check run", () => {
  it("runs nothing after a run that passed, and shows nothing", async () => {
    c = createChecksEnv();
    let list = [0, 1];
    checkpoints(c, () => list, none);
    const id = c.newSession(GATES);
    const first = c.turn(id, user("Add the feature"));
    await until(c.ended(id, first));
    expect(c.env.repo.get(id).checks?.lastRun).toEqual({ failing: [], checkpoint: 1 });
    list = [0, 1, 2];
    const second = c.turn(id, user("What did you change?"));
    await wait(80);
    expect(c.checkRuns()).toHaveLength(2);
    expect(c.card(id, second)).toBeUndefined();
    expect(c.sends()).toEqual([]);
  });

  it("runs again once something changed", async () => {
    c = createChecksEnv();
    let changed: string[] = [];
    checkpoints(
      c,
      () => [0, 1, 2],
      () => changed,
    );
    const id = c.newSession(GATES);
    await until(c.ended(id, c.turn(id, user("Add the feature"))));
    changed = ["src/a.ts"];
    await until(c.ended(id, c.turn(id, user("Now rename it"))));
    expect(c.checkRuns()).toHaveLength(4);
  });

  it("ends the rounds after a failing run when the loop's own round changed nothing", async () => {
    c = createChecksEnv();
    checkpoints(c, () => [0, 1], none);
    c.script.set("pnpm lint", [fail("unused variable")]);
    const id = c.newSession(GATES);
    c.turn(id, user("Add the feature"));
    // The failing run sends round 1; the agent's turn for it changes nothing.
    await until(() => c.card(id, "u2")?.item.status === "completed");
    const card = c.card(id, "u2");
    expect(card?.data).toMatchObject({ round: 1, outcome: "cap_reached", unchanged: true });
    expect(card?.item.message).toBe(
      "Nothing changed since the checks last failed; CodeFactory stopped",
    );
    // Never silent, and nothing ran for it: one run, one round.
    expect(c.checkRuns()).toEqual(["pnpm lint", "pnpm typecheck"]);
    expect(c.sends().map((s) => s.checksRound)).toEqual([1]);
    expect(c.env.repo.get(id).checks).toMatchObject({ capReached: true });
    expect(c.env.repo.get(id).checks?.lastRun).toMatchObject({ failing: ["Lint"], checkpoint: 1 });
  });

  it("still runs after a failing run when someone else started the turn", async () => {
    c = createChecksEnv();
    checkpoints(c, () => [0, 1], none);
    c.script.set("pnpm lint", [fail("unused variable")]);
    const id = c.newSession({ ...GATES, maxRounds: 1 });
    c.turn(id, user("Add the feature"));
    await until(() => c.env.repo.get(id).checks?.capReached === true);
    expect(c.card(id, "u2")?.data.unchanged).toBe(true);
    const before = c.checkRuns().length;
    // A person's message starts the count again; their turn (u3) changed nothing in the
    // worktree, but they may have changed something outside it, so the checks run.
    await c.sessions.send(id, { input: user("I fixed the config"), whenBusy: "queue" });
    await until(c.ended(id, "u3"));
    expect(c.checkRuns().length).toBe(before + 2);
    const card = c.card(id, "u3")?.data;
    expect(card).toMatchObject({ round: 0, outcome: "continuing" });
    expect(card?.unchanged).toBeUndefined();
  });

  it("always runs when there is no checkpoint to compare with", async () => {
    c = createChecksEnv();
    checkpoints(c, () => [], none);
    const id = c.newSession(GATES);
    await until(c.ended(id, c.turn(id, user("Add the feature"))));
    expect(c.env.repo.get(id).checks?.lastRun).toEqual({ failing: [] });
    await until(c.ended(id, c.turn(id, user("And again"))));
    expect(c.checkRuns()).toHaveLength(4);
  });
});

describe("what a run leaves on the session", () => {
  const data = (checks: CheckRunData["checks"]): CheckRunData => ({
    round: 0,
    maxRounds: 3,
    checks,
  });

  it("counts only the session's own failures", () => {
    const run = data([
      { command: "pnpm lint", name: "Lint", status: "failed", exitCode: 1, onBase: true },
      { command: "pnpm typecheck", status: "timed_out", exitCode: null },
      { command: "pnpm test", status: "passed", exitCode: 0 },
    ]);
    expect(ownFailures(run).map((r) => r.command)).toEqual(["pnpm typecheck"]);
    expect(lastRunOf(run, { checkpoint: 4, unguarded: true })).toEqual({
      failing: ["pnpm typecheck"],
      detail: "pnpm typecheck timed out",
      signature: expect.stringMatching(/^[0-9a-f]{16}$/),
      unguarded: true,
      checkpoint: 4,
    });
    // Only a gate that fails on the default branch too: nothing of the session's own failed.
    const inherited = data([{ command: "pnpm lint", status: "failed", exitCode: 1, onBase: true }]);
    expect(lastRunOf(inherited, { checkpoint: null })).toEqual({ failing: [] });
  });

  it("decides what an unchanged worktree means", () => {
    expect(unchangedVerdict({ failing: [] }, 0)).toBe("skip");
    expect(unchangedVerdict({ failing: [] }, 2)).toBe("skip");
    expect(unchangedVerdict({ failing: ["Lint"] }, 1)).toBe("end");
    expect(unchangedVerdict({ failing: ["Lint"] }, 0)).toBe("run");
  });
});
