import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AutonomyMode,
  agentEventToNewEvent,
  type Session,
  type StartSessionRequest,
} from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { FACTORY_STARTER } from "../src/services/factory/starter";
import { loopByDefault } from "../src/services/sessions/checks";
import { checksStoppedInboxId } from "../src/services/sessions/checks-stopped";
import {
  CHECKS,
  type ChecksEnv,
  createChecksEnv,
  fail,
  pass,
  T,
  until,
  user,
} from "./support/checks-env";

/**
 * Gates in Assisted and Manual (§9 Gates): a new session in an Assisted project keeps going
 * until checks pass unless its start says otherwise, and a session that stops with checks still
 * failing is reported in the inbox.
 */

let c: ChecksEnv;
afterEach(async () => {
  await c?.close();
});

/** Start a session in the project, in `mode`, with `checks` in its `.codefactory/project.json`. */
async function start(
  mode: AutonomyMode,
  req: Partial<StartSessionRequest> = {},
  checks: string[] = ["pnpm lint"],
) {
  c = createChecksEnv();
  c.env.githubProject = { ...c.env.githubProject, autonomyMode: mode };
  const folder = join(c.env.githubProject.path, ".codefactory");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "project.json"), JSON.stringify({ checks }));
  const started = await c.sessions.start({
    projectId: c.env.githubProject.id,
    role: "agent",
    provider: "fake",
    workspace: { mode: "worktree" },
    startedBy: { kind: "user" },
    ...req,
  } as StartSessionRequest);
  if (started.status !== "started") throw new Error(started.status);
  return c.env.repo.get(started.sessionId);
}

describe("a new session's checks loop when its start doesn't say", () => {
  it("is on in an Assisted project with checks", async () => {
    const session = await start("assisted");
    expect(session.checks).toEqual({
      commands: [{ command: "pnpm lint" }],
      untilPass: true,
      maxRounds: 3,
    });
  });

  it("is off in a Manual project, where it can still be asked for", async () => {
    expect((await start("manual")).checks?.untilPass).toBe(false);
    await c.close();
    expect((await start("manual", { untilChecksPass: true })).checks?.untilPass).toBe(true);
  });

  it("stays off in an Assisted project when the start says so", async () => {
    expect((await start("assisted", { untilChecksPass: false })).checks?.untilPass).toBe(false);
  });

  it("means nothing in a project without checks", async () => {
    expect((await start("assisted", {}, [])).checks).toBeNull();
  });

  it("is for sessions a person, the Assistant or an automation starts", () => {
    const assisted = { autonomyMode: "assisted" as const };
    const by = (startedBy: StartSessionRequest["startedBy"], role = "agent") =>
      loopByDefault({ role, startedBy } as StartSessionRequest, assisted, "auto");
    expect(by({ kind: "user" })).toBe(true);
    expect(by({ kind: "pm", id: "pm-session" })).toBe(true);
    expect(by({ kind: "automation", id: "a1" })).toBe(true);
    // Never a session the factory starts: it sets the loop itself, for its builders only.
    expect(by(FACTORY_STARTER)).toBe(false);
    expect(by({ kind: "orchestrator" })).toBe(false);
    // Role sessions have no checks.
    expect(by({ kind: "user" }, "pm")).toBe(false);
    // Read-only: the agent can't fix what fails.
    const person = { role: "agent", startedBy: { kind: "user" } } as StartSessionRequest;
    expect(loopByDefault(person, assisted, "read_only")).toBe(false);
    expect(loopByDefault(person, { autonomyMode: "manual" }, "auto")).toBe(false);
    expect(loopByDefault(person, null, "auto")).toBe(false);
  });
});

describe("a session that stops with checks still failing", () => {
  const stopped = (id: string) => c.env.inbox.find(checksStoppedInboxId(id));

  /** A session whose `pnpm test` keeps failing, run to its cap of 2 rounds. */
  async function atTheCap(patch: Partial<Session> = {}) {
    c = createChecksEnv({ reportStops: true });
    c.script.set("pnpm test", [fail("1 test failed: adds two numbers")]);
    const s = c.env.addSession({
      status: "running",
      checks: { ...CHECKS, maxRounds: 2 },
      resumeToken: "thread-1",
      title: "Add the calculator",
      ...patch,
    });
    c.env.store.append([agentEventToNewEvent(s.id, { type: "thread.started", thread: { id: T } })]);
    c.turn(s.id, user("Add the feature"));
    await until(() => c.card(s.id, "u3")?.data.outcome === "cap_reached");
    return s.id;
  }

  it("is reported in the inbox, with the failing check and the end of its output", async () => {
    const id = await atTheCap();
    const item = stopped(id);
    expect(item).toMatchObject({
      kind: "checks_stopped",
      status: "open",
      notify: "failure",
      priority: "normal",
      sessionId: id,
      projectId: c.env.githubProject.id,
      title: "1 check still fails: Add the calculator",
    });
    expect(item?.body).toContain("The checks still fail after 2 rounds");
    expect(item?.body).toContain("`pnpm test` failed (exit 1).");
    expect(item?.body).toContain("1 test failed: adds two numbers");
    // The check that passed isn't listed as failing.
    expect(item?.body).not.toContain("`pnpm typecheck` failed");
  });

  it("is closed by CodeFactory once the session's checks run again", async () => {
    const id = await atTheCap();
    expect(stopped(id)?.status).toBe("open");
    c.script.set("pnpm test", [pass()]);
    await c.sessions.send(id, { input: user("Try another way"), whenBusy: "queue" });
    await until(() => c.card(id, "u4")?.data.outcome === "passed");
    expect(stopped(id)).toMatchObject({
      status: "resolved",
      resolution: { by: "codefactory", note: "The session's checks ran again" },
    });
  });

  it("raises nothing for a session the factory started", async () => {
    const id = await atTheCap({ startedBy: FACTORY_STARTER });
    expect(c.env.repo.get(id).checks?.capReached).toBe(true);
    expect(stopped(id)).toBeUndefined();
  });

  it("raises nothing without an inbox to report to", async () => {
    c = createChecksEnv();
    c.script.set("pnpm test", [fail("broken")]);
    const id = c.newSession({ ...CHECKS, maxRounds: 1 });
    c.turn(id, user("Add the feature"));
    await until(() => c.env.repo.get(id).checks?.capReached === true);
    expect(stopped(id)).toBeUndefined();
  });
});
