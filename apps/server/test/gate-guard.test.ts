import type { Project, ProjectCheck } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { RunnerCommandError } from "../src/runner/client";
import { GateGuard } from "../src/services/factory/gate-guard";
import type { MainHead } from "../src/services/factory/github-port";
import type { RunnerPort } from "../src/services/runner-port";

/**
 * The default-branch guard (§10.1): a gate that fails on the default branch too isn't a builder's
 * to fix. It reads once per project and head, a named CI check first and its worktree otherwise.
 */

const project = {
  id: "p-app",
  name: "app",
  slug: "app",
  path: "/code/app",
  kind: "github",
  github: { owner: "acme", repo: "app", remoteUrl: "x", defaultBranch: "main" },
  defaultBranch: "main",
  agentCiEnv: true,
} as unknown as Project;

const LINT: ProjectCheck = { command: "pnpm lint", name: "Lint" };
const TYPES: ProjectCheck = { command: "pnpm typecheck" };
const TESTS: ProjectCheck = { command: "pnpm test", ciCheck: "test" };

interface Script {
  /** The default branch's head, as each read finds it. */
  head: MainHead | null;
  /** Exit code of each gate in the guard's worktree. */
  exits: Record<string, number>;
  /** What `workspace.guard` answers, or the error code it fails with. */
  prepare: Record<string, unknown> | { fail: string };
  /** Hold every `check.run` until released. */
  gate?: Promise<void>;
}

function guardWith(script: Script) {
  const calls: Array<{ name: string; command?: string }> = [];
  const sleeps: number[] = [];
  let clock = Date.parse("2026-11-29T10:00:00.000Z");
  const runner = {
    request: async (cmd: { name: string; command?: string }) => {
      calls.push({ name: cmd.name, ...(cmd.command ? { command: cmd.command } : {}) });
      if (cmd.name === "workspace.guard") {
        if ("fail" in script.prepare) {
          throw new RunnerCommandError(script.prepare.fail as string, "refused");
        }
        return {
          cwd: "/home/wt/app/guard",
          head: script.head?.sha,
          created: false,
          ...script.prepare,
        };
      }
      if (cmd.name === "check.run") {
        await script.gate;
        const exitCode = script.exits[cmd.command ?? ""] ?? 0;
        return {
          exitCode,
          timedOut: false,
          cancelled: false,
          durationMs: 5,
          output: "",
          truncated: false,
        };
      }
      throw new Error(`unexpected ${cmd.name}`);
    },
  } as unknown as RunnerPort;
  const guard = new GateGuard({
    runner,
    mainHead: async () => script.head,
    seenSetups: () => [["pnpm install"]],
    ciGraceMs: 60_000,
    now: () => new Date(clock),
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });
  const runs = () => calls.filter((c) => c.name === "check.run").map((c) => c.command);
  const prepares = () => calls.filter((c) => c.name === "workspace.guard").length;
  return { guard, calls, sleeps, runs, prepares };
}

const head = (patch: Partial<MainHead> = {}): MainHead => ({
  sha: "abc1234",
  checks: "success",
  failed: [],
  passed: [],
  ...patch,
});

describe("the default-branch guard", () => {
  it("says which gates fail on the default branch too, from its worktree", async () => {
    const g = guardWith({ head: head(), exits: { "pnpm lint": 1 }, prepare: {} });
    const read = await g.guard.read(project, [LINT, TYPES]);
    expect(read.head).toBe("abc1234");
    expect(Object.fromEntries(read.gates)).toEqual({
      "pnpm lint": "red",
      "pnpm typecheck": "green",
    });
    expect(read.unavailable).toBeNull();
    expect(g.runs()).toEqual(["pnpm lint", "pnpm typecheck"]);
  });

  it("reads once when two builders fail at the same time", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const g = guardWith({ head: head(), exits: { "pnpm lint": 1 }, prepare: {}, gate });
    const first = g.guard.read(project, [LINT]);
    const second = g.guard.read(project, [LINT]);
    expect(g.guard.isReading(project.id)).toBe(true);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a.gates.get("pnpm lint")).toBe("red");
    expect(b.gates.get("pnpm lint")).toBe("red");
    // One move of the worktree and one run of the gate, for both callers.
    expect(g.prepares()).toBe(1);
    expect(g.runs()).toEqual(["pnpm lint"]);
    expect(g.guard.isReading(project.id)).toBe(false);
    // And a third caller on the same head is answered from memory.
    await g.guard.read(project, [LINT]);
    expect(g.runs()).toEqual(["pnpm lint"]);
  });

  it("reads again on a new head of the default branch", async () => {
    const script: Script = { head: head(), exits: { "pnpm lint": 1 }, prepare: {} };
    const g = guardWith(script);
    await g.guard.read(project, [LINT]);
    script.head = head({ sha: "def5678" });
    script.exits = {};
    const read = await g.guard.read(project, [LINT]);
    expect(read.gates.get("pnpm lint")).toBe("green");
    expect(g.runs()).toEqual(["pnpm lint", "pnpm lint"]);
  });

  it("takes a named CI check's result on the head, and runs nothing locally", async () => {
    const red = guardWith({
      head: head({ checks: "failure", failed: ["test"] }),
      exits: {},
      prepare: {},
    });
    expect((await red.guard.read(project, [TESTS])).gates.get("pnpm test")).toBe("red");
    const green = guardWith({ head: head({ passed: ["test", "lint"] }), exits: {}, prepare: {} });
    expect((await green.guard.read(project, [TESTS])).gates.get("pnpm test")).toBe("green");
    for (const g of [red, green]) expect(g.calls).toEqual([]);
  });

  it("waits for a CI check that still runs, then falls back to the worktree", async () => {
    const script: Script = {
      head: head({ checks: "pending" }),
      exits: { "pnpm test": 1 },
      prepare: {},
    };
    const g = guardWith(script);
    const read = await g.guard.read(project, [TESTS]);
    // It waited out the CI grace period (60 s here) before running anything itself.
    expect(g.sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(60_000);
    expect(read.gates.get("pnpm test")).toBe("red");
    expect(g.runs()).toEqual(["pnpm test"]);
  });

  it("stops waiting as soon as the CI check reports", async () => {
    const script: Script = { head: head({ checks: "pending" }), exits: {}, prepare: {} };
    const g = guardWith(script);
    const reading = g.guard.read(project, [TESTS]);
    script.head = head({ checks: "success", passed: ["test"] });
    expect((await reading).gates.get("pnpm test")).toBe("green");
    expect(g.runs()).toEqual([]);
  });

  it("falls back at once when CI finished without that check", async () => {
    const g = guardWith({ head: head({ passed: ["lint"] }), exits: {}, prepare: {} });
    const read = await g.guard.read(project, [TESTS]);
    expect(g.sleeps).toEqual([]);
    expect(read.gates.get("pnpm test")).toBe("green");
    expect(g.runs()).toEqual(["pnpm test"]);
  });

  it("says why it can't read, and asks again next time", async () => {
    const failed = guardWith({
      head: head(),
      exits: {},
      prepare: {
        setup: [{ command: "pnpm install", exitCode: 1, ok: false, outputTail: "ENOSPC" }],
      },
    });
    const read = await failed.guard.read(project, [LINT]);
    expect(read.gates.size).toBe(0);
    expect(read.unavailable).toMatchObject({ kind: "setup_failed" });
    expect(read.unavailable?.detail).toContain("pnpm install");
    // Nothing ran in a worktree whose setup failed, and the next read tries again.
    expect(failed.runs()).toEqual([]);
    await failed.guard.read(project, [LINT]);
    expect(failed.prepares()).toBe(2);

    const held = guardWith({
      head: head(),
      exits: {},
      prepare: { heldSetup: { commands: ["x"] } },
    });
    expect((await held.guard.read(project, [LINT])).unavailable?.kind).toBe("setup_held");

    const old = guardWith({ head: head(), exits: {}, prepare: { fail: "bad_request" } });
    const refused = (await old.guard.read(project, [LINT])).unavailable;
    expect(refused).toMatchObject({ kind: "runner" });
    expect(refused?.detail).toContain("earlier version");

    const away = guardWith({ head: head(), exits: {}, prepare: { fail: "runner_unavailable" } });
    expect((await away.guard.read(project, [LINT])).unavailable?.detail).toBe(
      "the runner didn't answer",
    );

    const offline = guardWith({ head: null, exits: {}, prepare: {} });
    expect(await offline.guard.read(project, [LINT])).toMatchObject({
      head: null,
      unavailable: { kind: "github" },
    });
  });

  it("keeps a reading under the head it was taken at, and reads again for the head asked", async () => {
    // The worktree ends up one head ahead once (the branch moved while it was prepared), then
    // at the head asked for. The gate fails on the newer head and passes on the one asked.
    const script: Script = { head: head(), exits: {}, prepare: {} };
    const g = guardWith(script);
    const at = ["def5678", "abc1234"];
    const exits = [1, 0];
    script.prepare = {
      get head() {
        return at[Math.min(g.prepares() - 1, at.length - 1)];
      },
    };
    Object.defineProperty(script.exits, "pnpm lint", { get: () => exits[g.runs().length - 1] });
    const read = await g.guard.read(project, [LINT]);
    // Not the newer head's red: the standing of the head that was asked about.
    expect(read.gates.get("pnpm lint")).toBe("green");
    expect(g.runs()).toEqual(["pnpm lint", "pnpm lint"]);
    // The newer head's reading wasn't thrown away: asking about that head runs nothing more.
    script.head = head({ sha: "def5678" });
    script.prepare = {};
    const newer = await g.guard.read(project, [LINT]);
    expect(newer.gates.get("pnpm lint")).toBe("red");
    expect(g.runs()).toHaveLength(2);
  });

  it("gives no standing when the default branch really moved on", async () => {
    const script: Script = {
      head: head(),
      exits: { "pnpm lint": 1 },
      prepare: { head: "def5678" },
    };
    const g = guardWith(script);
    const reading = g.guard.read(project, [LINT]);
    // By the time the worktree was read, the branch's head is the newer one.
    script.head = head({ sha: "def5678" });
    const read = await reading;
    expect(read.gates.has("pnpm lint")).toBe(false);
    expect(read.unavailable).toMatchObject({ kind: "moved" });
    // One use of the worktree, not a retry loop, and its reading serves the new head.
    expect(g.runs()).toEqual(["pnpm lint"]);
    expect((await g.guard.read(project, [LINT])).gates.get("pnpm lint")).toBe("red");
    expect(g.runs()).toEqual(["pnpm lint"]);
  });

  it("uses one worktree at a time: gates of one project never run side by side", async () => {
    const g = guardWith({ head: head(), exits: {}, prepare: {} });
    await Promise.all([g.guard.read(project, [LINT]), g.guard.read(project, [TYPES])]);
    // Each use is a move followed by its gate, never interleaved.
    expect(g.calls.map((c) => c.name)).toEqual([
      "workspace.guard",
      "check.run",
      "workspace.guard",
      "check.run",
    ]);
  });
});
