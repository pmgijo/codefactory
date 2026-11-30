import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  CheckRunData,
  Project,
  ProjectCheck,
  StartSessionRequest,
} from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { gateRedInboxId, guardDownInboxId } from "../src/services/factory/guard-state";
import type { RunnerPort } from "../src/services/runner-port";
import {
  checksStoppedBody,
  checksStoppedInboxId,
  UNGUARDED_NOTE,
} from "../src/services/sessions/checks-stopped";
import {
  CHECKS,
  type ChecksEnv,
  createChecksEnv,
  fail,
  pass,
  until,
  user,
} from "./support/checks-env";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * The default-branch guard for sessions outside the factory (§10.1): a session a person started
 * asks the same guard when one of its gates fails, so a gate red on the default branch isn't
 * its failure. Where the guard doesn't reach, nothing is read and every failure stays its own.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { enable } = factorySteps(() => env);

const LINT: ProjectCheck = { command: "pnpm lint", name: "Lint" };
const TEST: ProjectCheck = { command: "pnpm test", name: "Test" };

/** What the project's own `.codefactory/project.json` says its checks are (read afresh). */
function projectChecks(...checks: ProjectCheck[]) {
  const dir = join(env.project.path, ".codefactory");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "project.json"), JSON.stringify({ checks }));
}

/** The guard's commands the runner was sent. */
let guardCalls: string[] = [];

/** The guard's worktree: ready, and `exit` is how the gate ends there. */
function guardWorks(exit: number) {
  guardCalls = [];
  env.runnerAnswers["workspace.guard"] = () => {
    guardCalls.push("workspace.guard");
    return { cwd: `${env.dir}/wt/app/guard`, head: env.gh.main.sha, created: false };
  };
  env.runnerAnswers["check.run"] = () => {
    guardCalls.push("check.run");
    return {
      exitCode: exit,
      timedOut: false,
      cancelled: false,
      durationMs: 5,
      output: "",
      truncated: false,
    };
  };
}
/** The guard can't prepare its worktree: its setup fails. */
function guardFails() {
  guardCalls = [];
  env.runnerAnswers["workspace.guard"] = () => ({
    cwd: `${env.dir}/wt/app/guard`,
    head: env.gh.main.sha,
    created: true,
    setup: [{ command: "pnpm install", exitCode: 1, ok: false, outputTail: "ENOSPC" }],
  });
}

/** A session a person started in the project (Assisted unless the test changed the mode). */
async function personSession() {
  const started = await env.sessions.start({
    projectId: env.project.id,
    role: "agent",
    provider: "claude",
    startedBy: { kind: "user" },
    workspace: { mode: "worktree" },
  } as StartSessionRequest);
  if (started.status !== "started") throw new Error(started.status);
  return env.repo.get(started.sessionId);
}
/** The same session with its checks loop on and `pnpm lint` as its turn gate, as it ran it. */
async function gatedSession() {
  const session = await personSession();
  env.repo.update(session.id, (s) => ({
    ...s,
    checks: { commands: [LINT], untilPass: true, maxRounds: 3 },
  }));
  return env.repo.get(session.id);
}
const baseline = async () => env.factory.gateBaseline(await personSession(), [LINT]);
const inbox = (id: string) => env.inbox.find(id);

describe("a failing gate of a session a person started", () => {
  it("isn't the session's when it fails on the default branch too", async () => {
    env = createFactoryEnv();
    guardWorks(1);
    expect(await baseline()).toEqual({ onBase: ["pnpm lint"], unguarded: false });
    const red = inbox(gateRedInboxId(env.project.id));
    expect(red).toMatchObject({ status: "open", kind: "gate_guard", priority: "normal" });
    // Worded for sessions: this project has no builders.
    expect(red?.body).toContain("`Lint` fails on the default branch itself");
    expect(red?.body).toContain("isn't sent back to a session");
    expect(red?.body).not.toMatch(/builder/);
    // Read once per head: a second session's failure asks the runner nothing more.
    const asked = guardCalls.length;
    expect(await baseline()).toEqual({ onBase: ["pnpm lint"], unguarded: false });
    expect(guardCalls).toHaveLength(asked);
  });

  it("closes its inbox item once a later reading, on a newer head, finds the gate green", async () => {
    env = createFactoryEnv();
    projectChecks(LINT);
    guardWorks(1);
    expect(await baseline()).toEqual({ onBase: ["pnpm lint"], unguarded: false });
    expect(inbox(gateRedInboxId(env.project.id))?.status).toBe("open");
    // Same head again: still red there, and still the one item.
    expect(await baseline()).toEqual({ onBase: ["pnpm lint"], unguarded: false });
    expect(inbox(gateRedInboxId(env.project.id))?.status).toBe("open");
    // The default branch is fixed: a new head, and the next failing gate of any session reads it.
    env.gh.main.sha = "fixed-head";
    guardWorks(0);
    expect(await baseline()).toEqual({ onBase: [], unguarded: false });
    expect(inbox(gateRedInboxId(env.project.id))).toMatchObject({
      status: "resolved",
      resolution: { reason: "The gates read there pass" },
    });
    // Red again on a later head: the item opens again.
    env.gh.main.sha = "broken-again";
    guardWorks(1);
    expect(await baseline()).toEqual({ onBase: ["pnpm lint"], unguarded: false });
    expect(inbox(gateRedInboxId(env.project.id))?.status).toBe("open");
  });

  it("stays closed when a person dismissed it and the branch is red on a later head", async () => {
    env = createFactoryEnv();
    guardWorks(1);
    await baseline();
    await env.inbox.resolve(gateRedInboxId(env.project.id), { status: "dismissed" });
    env.gh.main.sha = "newer-head";
    guardWorks(0);
    expect(await baseline()).toEqual({ onBase: [], unguarded: false });
    expect(inbox(gateRedInboxId(env.project.id))?.status).toBe("dismissed");
  });

  it("is the session's own when it passes on the default branch", async () => {
    env = createFactoryEnv();
    guardWorks(0);
    expect(await baseline()).toEqual({ onBase: [], unguarded: false });
    expect(inbox(gateRedInboxId(env.project.id))).toBeUndefined();
    expect(inbox(guardDownInboxId(env.project.id))).toBeUndefined();
  });

  it("stays the session's own when the guard can't run, said once at normal priority", async () => {
    env = createFactoryEnv();
    guardFails();
    expect(await baseline()).toEqual({ onBase: [], unguarded: true });
    const down = inbox(guardDownInboxId(env.project.id));
    expect(down).toMatchObject({ status: "open", kind: "gate_guard", priority: "normal" });
    expect(down?.body).toContain("setup failed there (`pnpm install`)");
    expect(down?.body).toContain("Nothing is held up by this");
    expect(down?.body).not.toMatch(/build/);
    await baseline();
    expect(inbox(guardDownInboxId(env.project.id))?.updatedAt).toBe(down?.updatedAt);
  });

  it("keeps the factory's wording and priority in a factory mode", async () => {
    env = createFactoryEnv();
    await enable();
    guardFails();
    expect(await baseline()).toEqual({ onBase: [], unguarded: true });
    const down = inbox(guardDownInboxId(env.project.id));
    expect(down).toMatchObject({ priority: "high" });
    expect(down?.body).toContain("no new build starts");
  });
});

describe("the checks loop of a session, told a gate fails on the default branch too", () => {
  let c: ChecksEnv;
  afterEach(async () => {
    await c?.close();
  });
  const stopped = (id: string) => c.env.inbox.find(checksStoppedInboxId(id));

  it("sends the agent nothing and uses no round when that is the only failure", async () => {
    c = createChecksEnv({
      reportStops: true,
      baseline: async () => ({ onBase: ["pnpm test"], unguarded: false }),
    });
    c.script.set("pnpm test", [fail("main is broken")]);
    const id = c.newSession(CHECKS);
    const first = c.turn(id, user("Add the feature"));
    await until(c.ended(id, first));
    const card = c.card(id, first);
    expect(card?.data.outcome).toBe("passed");
    expect(card?.item.message).toBe(
      "Nothing of this session's failed; 1 of 2 checks fails on the default branch too",
    );
    // No round was spent on it, so the session never reaches its cap this way.
    expect(c.sends()).toEqual([]);
    expect(c.env.repo.get(id).checks).toMatchObject({ lastRun: { failing: [] } });
    expect(c.env.repo.get(id).checks?.capReached).toBeUndefined();
    expect(stopped(id)).toBeUndefined();
  });

  it("sends back only the session's own failure, and names the other apart at the cap", async () => {
    c = createChecksEnv({
      reportStops: true,
      baseline: async () => ({ onBase: ["pnpm test"], unguarded: false }),
    });
    c.script.set("pnpm test", [fail("main is broken")]);
    c.script.set("pnpm typecheck", [fail("TS2322 in src/a.ts")]);
    const id = c.newSession({ ...CHECKS, maxRounds: 1 });
    c.turn(id, user("Add the feature"));
    await until(() => c.env.repo.get(id).checks?.capReached === true);
    const sent = c.sends()[0]?.text ?? "";
    expect(sent).toContain("`pnpm typecheck` failed (exit 1)");
    expect(sent).toContain("Leave `pnpm test` alone: it fails on the default branch too");
    const item = stopped(id);
    expect(item?.title).toMatch(/^1 check still fails: /);
    expect(item?.body).toContain(
      "Also failing, on the default branch too (not this session's): `pnpm test`.",
    );
  });
});

describe("the default-branch item outside the factory modes", () => {
  /** Outside a factory mode nothing reads on a timer: a session's passing gates look again. */
  const redItem = () => inbox(gateRedInboxId(env.project.id));

  it("closes once a session's gates run and pass on a newer head, and opens again if red", async () => {
    env = createFactoryEnv();
    env.runnerAnswers["git.branches"] = () => ({
      current: "main",
      defaultBranch: "main",
      branches: [],
    });
    projectChecks(LINT);
    guardWorks(1);
    const session = await gatedSession();
    expect(await env.factory.gateBaseline(session, [LINT])).toMatchObject({
      onBase: ["pnpm lint"],
    });
    expect(redItem()?.status).toBe("open");
    // The body no longer tells a person to close it by hand.
    expect(redItem()?.body).toContain("closes once it passes");
    // The gates the item names are what is asked again, from the project's checks.
    env.gh.main.sha = "fixed-head";
    guardWorks(0);
    await env.factory.recheckGateRed(session);
    expect(redItem()).toMatchObject({ status: "resolved" });
  });

  it("is asked by the checks loop when a run passes, and only then", async () => {
    const asked: string[] = [];
    const c = createChecksEnv({
      afterPass: async (session) => {
        asked.push(session.id);
      },
    });
    try {
      // The first run fails and is sent back: a failing run asks nothing. The agent's fix turn
      // then passes the gates, and that run asks, once.
      c.script.set("pnpm test", [fail("1 failed"), pass()]);
      const id = c.newSession();
      const first = c.turn(id, user("Add the feature"));
      await until(() => c.sends().length === 1);
      expect(c.card(id, first)?.data.outcome).toBe("continuing");
      await until(c.ended(id, "u2"));
      expect(c.card(id, "u2")?.data.outcome).toBe("passed");
      await until(() => asked.length > 0);
      // Two runs, one of them failed: it asked once, for the run that passed.
      expect(asked).toEqual([id]);
    } finally {
      await c.close();
    }
  });

  it("does nothing while the item is closed, dismissed or the branch is still red", async () => {
    env = createFactoryEnv();
    projectChecks(LINT);
    guardWorks(1);
    const session = await gatedSession();
    // No item: nothing is read.
    guardCalls = [];
    await env.factory.recheckGateRed(session);
    expect(guardCalls).toEqual([]);
    await env.factory.gateBaseline(session, [LINT]);
    // Still red on the same head: the item stays open.
    await env.factory.recheckGateRed(session);
    expect(redItem()?.status).toBe("open");
    // A person dismissed it: it isn't asked about again.
    await env.inbox.resolve(gateRedInboxId(env.project.id), { status: "dismissed" });
    env.gh.main.sha = "fixed-head";
    guardWorks(0);
    await env.factory.recheckGateRed(session);
    expect(guardCalls).toEqual([]);
    expect(redItem()?.status).toBe("dismissed");
  });

  it("is read in a factory mode too: nothing re-reads the branch on a timer there either", async () => {
    env = createFactoryEnv();
    projectChecks(LINT);
    guardWorks(1);
    const session = await gatedSession();
    await env.factory.gateBaseline(session, [LINT]);
    env.updateProject({ autonomyMode: "dark_factory" } as Partial<Project>);
    env.gh.main.sha = "fixed-head";
    guardWorks(0);
    await env.factory.recheckGateRed(session);
    expect(redItem()?.status).toBe("resolved");
  });
});

describe("the item closes only when the gates it names pass", () => {
  const redItem = () => inbox(gateRedInboxId(env.project.id));
  /** A gate that fails on the default branch only for the commands in `red`. */
  function branch(sha: string, red: string[]) {
    guardCalls = [];
    env.gh.main.sha = sha;
    env.runnerAnswers["workspace.guard"] = () => ({
      cwd: `${env.dir}/wt/app/guard`,
      head: env.gh.main.sha,
      created: false,
    });
    env.runnerAnswers["check.run"] = (command) => {
      const ran = (command as { command?: string }).command ?? "?";
      guardCalls.push(ran);
      const fails = red.includes(ran);
      return {
        exitCode: fails ? 1 : 0,
        timedOut: false,
        cancelled: false,
        durationMs: 5,
        output: "",
        truncated: false,
      };
    };
  }
  /** A session that runs only `gates` (its own turn gates). */
  async function sessionRunning(...gates: ProjectCheck[]) {
    const session = await personSession();
    env.repo.update(session.id, (s) => ({
      ...s,
      checks: { commands: gates, untilPass: true, maxRounds: 3 },
    }));
    return env.repo.get(session.id);
  }

  it("records the red gates and the head on the item, and adds gates found red later", async () => {
    env = createFactoryEnv();
    projectChecks(LINT, TEST);
    branch("head-1", ["pnpm test"]);
    await env.factory.gateBaseline(await sessionRunning(TEST), [TEST]);
    expect(redItem()?.redGates).toEqual({ commands: ["pnpm test"], head: "head-1" });
    // Another gate is found red while it is open: it is added, and both are named.
    branch("head-1", ["pnpm test", "pnpm lint"]);
    await env.factory.gateBaseline(await sessionRunning(LINT), [LINT]);
    expect(redItem()?.redGates?.commands.sort()).toEqual(["pnpm lint", "pnpm test"]);
    expect(redItem()?.body).toContain("`Lint`");
    expect(redItem()?.body).toContain("`Test`");
  });

  it("stays open when a session that runs only lint passes, and closes when test passes", async () => {
    env = createFactoryEnv();
    projectChecks(LINT, TEST);
    branch("head-1", ["pnpm test"]);
    const testSession = await sessionRunning(TEST);
    await env.factory.gateBaseline(testSession, [TEST]);
    expect(redItem()?.status).toBe("open");
    // A session that runs only `lint` fails and reads it: lint is green on the branch, which
    // says nothing about `test`. The item neither closes nor changes.
    const before = redItem();
    await env.factory.gateBaseline(await sessionRunning(LINT), [LINT]);
    expect(redItem()).toEqual(before);
    // Its passing run looks again at the gates the item names, not at lint: test is still red.
    await env.factory.recheckGateRed(await sessionRunning(LINT));
    expect(redItem()?.status).toBe("open");
    expect(guardCalls).toContain("pnpm test");
    // `test` passes on a new head: now it closes.
    branch("head-2", []);
    await env.factory.recheckGateRed(await sessionRunning(LINT));
    expect(redItem()).toMatchObject({
      status: "resolved",
      resolution: { reason: "The gates read there pass" },
    });
  });

  it("closes only when every gate it names was read and passes", async () => {
    env = createFactoryEnv();
    projectChecks(LINT, TEST);
    branch("head-1", ["pnpm test", "pnpm lint"]);
    await env.factory.gateBaseline(await sessionRunning(LINT, TEST), [LINT, TEST]);
    expect(redItem()?.redGates?.commands.sort()).toEqual(["pnpm lint", "pnpm test"]);
    // A reading that finds lint green, but never read test: it stays open.
    branch("head-2", ["pnpm test"]);
    await env.factory.gateBaseline(await sessionRunning(LINT), [LINT]);
    expect(redItem()?.status).toBe("open");
    // Test still red on a later head: still open. Both green: closed.
    await env.factory.recheckGateRed(await sessionRunning(LINT));
    expect(redItem()?.status).toBe("open");
    branch("head-3", []);
    await env.factory.recheckGateRed(await sessionRunning(LINT));
    expect(redItem()?.status).toBe("resolved");
  });

  it("is no longer held open by a gate that has left the project's checks", async () => {
    env = createFactoryEnv();
    projectChecks(LINT, TEST);
    branch("head-1", ["pnpm test"]);
    const session = await sessionRunning(TEST);
    await env.factory.gateBaseline(session, [TEST]);
    expect(redItem()?.status).toBe("open");
    // `test` is taken out of the project's checks: nothing is left that could be read green.
    projectChecks(LINT);
    guardCalls = [];
    await env.factory.recheckGateRed(session);
    expect(redItem()).toMatchObject({
      status: "resolved",
      resolution: { reason: "None of its gates is in the project's checks any more" },
    });
    expect(guardCalls).toEqual([]);
  });

  it("closes an item raised before it named its gates on a green reading, as it did", async () => {
    env = createFactoryEnv();
    projectChecks(LINT);
    branch("head-1", ["pnpm lint"]);
    const session = await gatedSession();
    await env.factory.gateBaseline(session, [LINT]);
    // The same item as an older server stored it: no gates on it.
    const stored = redItem();
    if (stored) env.inbox.put({ ...stored, redGates: undefined });
    expect(redItem()?.redGates).toBeUndefined();
    branch("head-2", []);
    await env.factory.recheckGateRed(session);
    expect(redItem()?.status).toBe("resolved");
  });
});

describe("a project that isn't on GitHub", () => {
  /** The same project, kept as a local git repository: no GitHub to ask for the default branch. */
  const local = () =>
    env.updateProject({ kind: "local", isGitRepo: true } as unknown as Partial<Project>);

  it("is read from its own repository, by the runner, never through GitHub", async () => {
    env = createFactoryEnv();
    guardWorks(1);
    local();
    // The default branch's head is the one the runner's worktree is at after its fetch.
    env.gh.main.sha = "local-head-1";
    expect(await baseline()).toEqual({ onBase: ["pnpm lint"], unguarded: false });
    expect(guardCalls).toEqual(["workspace.guard", "check.run"]);
    expect(inbox(gateRedInboxId(env.project.id))).toMatchObject({ status: "open" });
    // Read once per head: a second failure asks the runner to run nothing more.
    const asked = guardCalls.length;
    expect(await baseline()).toEqual({ onBase: ["pnpm lint"], unguarded: false });
    expect(guardCalls.slice(asked)).toEqual(["workspace.guard"]);
  });

  it("fetches once per read, on the first prepare only, however many gates it reads", async () => {
    env = createFactoryEnv();
    projectChecks(LINT, TEST);
    local();
    const prepares: Array<{ fetch?: boolean }> = [];
    env.runnerAnswers["workspace.guard"] = (command) => {
      prepares.push(command as { fetch?: boolean });
      return { cwd: `${env.dir}/wt/app/guard`, head: "local-head-1", created: false };
    };
    env.runnerAnswers["check.run"] = () => ({
      exitCode: 0,
      timedOut: false,
      cancelled: false,
      durationMs: 5,
      output: "",
      truncated: false,
    });
    const session = await personSession();
    await env.factory.gateBaseline(session, [LINT, TEST]);
    // Two gates, two prepares: only the first is asked to fetch.
    expect(prepares).toHaveLength(2);
    expect(prepares[0]?.fetch).toBeUndefined();
    expect(prepares[1]?.fetch).toBe(false);
    // The next read starts with a fetch again: the branch may have moved since.
    prepares.length = 0;
    await env.factory.gateBaseline(session, [LINT, TEST]);
    expect(prepares[0]?.fetch).toBeUndefined();
  });

  it("is green when the gate passes there, so it stays the session's own", async () => {
    env = createFactoryEnv();
    guardWorks(0);
    local();
    expect(await baseline()).toEqual({ onBase: [], unguarded: false });
    expect(inbox(gateRedInboxId(env.project.id))).toBeUndefined();
  });

  it("says it couldn't be checked when the runner can't prepare its worktree", async () => {
    env = createFactoryEnv();
    guardFails();
    local();
    expect(await baseline()).toEqual({ onBase: [], unguarded: true });
    expect(inbox(guardDownInboxId(env.project.id))).toMatchObject({ status: "open" });
  });

  it("is not read when it isn't a git repository at all", async () => {
    env = createFactoryEnv();
    guardWorks(1);
    env.updateProject({ kind: "local", isGitRepo: false } as unknown as Partial<Project>);
    expect(await baseline()).toEqual({ onBase: [], unguarded: true });
    expect(guardCalls).toEqual([]);
  });
});

describe("where the guard doesn't reach", () => {
  it.each([
    ["a project whose sessions run in Docker", { execution: { backend: "docker" } }],
  ] as const)(
    "reads nothing for %s, and notes that it couldn't be checked",
    async (_what, patch) => {
      env = createFactoryEnv();
      guardWorks(1);
      env.updateProject(patch as unknown as Partial<Project>);
      expect(await baseline()).toEqual({ onBase: [], unguarded: true });
      expect(guardCalls).toEqual([]);
      expect(inbox(gateRedInboxId(env.project.id))).toBeUndefined();
      expect(inbox(guardDownInboxId(env.project.id))).toBeUndefined();
    },
  );

  it("reads nothing for a session on a runner other than the home runner", async () => {
    env = createFactoryEnv();
    guardWorks(1);
    const session = await personSession();
    const home = env.factory.ctx.runnerOf;
    env.factory.ctx.runnerOf = (id) =>
      id === session.id
        ? ({ ...home(id), remote: () => ({ backend: "docker" }) } as RunnerPort)
        : home(id);
    expect(await env.factory.gateBaseline(session, [LINT])).toEqual({
      onBase: [],
      unguarded: true,
    });
    expect(guardCalls).toEqual([]);
  });

  it("reads nothing for a session that isn't an agent's", async () => {
    env = createFactoryEnv();
    guardWorks(1);
    const session = { ...(await personSession()), role: "pm" as const };
    expect(await env.factory.gateBaseline(session, [LINT])).toBeNull();
    expect(guardCalls).toEqual([]);
  });
});

describe("the stop item when the default branch couldn't be checked", () => {
  const data = {
    round: 3,
    maxRounds: 3,
    outcome: "cap_reached",
    checks: [{ command: "pnpm lint", name: "Lint", status: "failed", exitCode: 1 }],
  } as unknown as CheckRunData;

  it("says so, and says nothing when it could be", () => {
    expect(checksStoppedBody(data, true)).toContain(UNGUARDED_NOTE);
    expect(checksStoppedBody(data, true)).toContain("may fail on the default branch too");
    expect(checksStoppedBody(data)).not.toContain(UNGUARDED_NOTE);
    expect(checksStoppedBody(data, false)).not.toContain("couldn't be checked");
  });
});
