import { afterEach, describe, expect, it, vi } from "vitest";
import { ServiceError } from "../src/services/errors";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";

let env: FactoryEnv;
afterEach(() => env?.close());

const tick = () => env.factory.tick(env.project.id);
const loop = () => env.factory.data.loopOrNew(env.project.id);
const session = (id: string | null | undefined) => env.repo.get(id as string);

function darkFactory() {
  env = createFactoryEnv({ limits: { maxConcurrentSessions: 3 } });
  env.factory.setMode(env.project.id, {
    mode: "dark_factory",
    limits: { ...env.project.factoryLimits, maxConcurrentSessions: 3 },
    tuning: { discoveryPerRound: 1, maxIssuesPerRound: 1 },
  });
}

/** Run round 1 to its end and stop the scout's session, as a restart or a person would. */
async function firstRoundThenStopped(): Promise<string> {
  await tick();
  const scout = session(loop().scout.sessionId);
  await env.factory.planRound(scout, { lenses: [{ area: "ux", focus: "forms" }] });
  await tick();
  const lens = session(loop().scout.lensSessions.ux);
  await env.factory.reportFindings(lens, [], "the editor and its tests");
  await tick();
  await env.setStatus(scout.id, "idle");
  await tick();
  expect(loop().scout.round).toBeNull();
  await env.setStatus(scout.id, "stopped");
  return scout.id;
}

describe("a scout session that can't be woken (§10.1)", () => {
  it("is retired once, the round waits its interval, and the next round starts a fresh one", async () => {
    darkFactory();
    const scoutId = await firstRoundThenStopped();

    // Reopening the stopped session fails at once, as the session service does it: the session
    // reads running, goes back to stopped, and the send throws (not a runner restart).
    const sessions = env.sessions as unknown as Record<string, unknown>;
    const send = env.sessions.send.bind(env.sessions);
    let wakes = 0;
    sessions.send = async (...args: Parameters<typeof send>) => {
      if (args[0] !== scoutId) return send(...args);
      wakes++;
      env.repo.update(scoutId, (s) => ({ ...s, status: "running" }));
      env.repo.update(scoutId, (s) => ({ ...s, status: "stopped" }));
      throw new ServiceError(502, "provider_error", "The provider refused to open the session.");
    };

    env.clock.offsetMs = 7 * 3_600_000;
    const starts = env.starts.length;
    const tried = env.now().getTime();
    // Each failed wake changes the session's status, which schedules the next tick at once.
    for (let i = 0; i < 5; i++) await tick();
    expect(wakes).toBe(1);
    expect(env.starts).toHaveLength(starts);
    const scout = loop().scout;
    expect(scout.round).toBeNull();
    expect(scout.sessionId).toBeNull();
    // The attempt counts as the last round, so the next one waits the round interval.
    expect(Date.parse(scout.lastRoundAt ?? "")).toBeGreaterThanOrEqual(tried);
    expect(scout.lastRoundNote).toBe(
      "The scout's session couldn't be woken (The provider refused to open the session): the next round starts a fresh one.",
    );
    await vi.waitFor(() => expect(env.archived).toContain(scoutId));
    const status = await env.factory.status(env.project.id);
    expect(status.scout?.lastRoundNote).toBe(scout.lastRoundNote);

    // A round interval later the scout starts again, on a new session.
    env.clock.offsetMs += 7 * 3_600_000;
    await tick();
    expect(wakes).toBe(1);
    expect(env.starts.map((s) => s.workKey).slice(starts)).toEqual(["factory:scout"]);
    expect(loop().scout.sessionId).not.toBe(scoutId);
    expect(loop().scout.round?.phase).toBe("planning");
  });
});
