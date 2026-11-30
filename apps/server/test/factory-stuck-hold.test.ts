import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { sessions } from "../src/db/schema";
import { RunnerCommandError } from "../src/runner/client";
import { markStuck } from "../src/services/factory/outcomes";
import { stuckDecisionId, stuckInboxId } from "../src/services/factory/stuck";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";
import type { FakePr } from "./support/fake-factory-github";

/**
 * Work stopped for a person starts no agent (§10.1, Truly stuck): no rebase request, no
 * integrator and no rebuild, in the pass that stopped it or any later one, until the person
 * retries it or closes its inbox item (its recorded decision, in a dark factory).
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, verifying, readAgainSoon } = factorySteps(() => env);

const AHEAD = { head: "local-2", changed: false, relation: "ahead", ahead: 2 };
const HELD = /nothing is started while this item waits for you/;

const integratorStarts = (pr: FakePr) =>
  env.starts.filter((s) => s.workKey === `factory:integrate:${pr.ref.number}`);
const to = (sessionId: string) => env.messages.filter((m) => m.sessionId === sessionId);

/** A pass once the five-minute recheck of an owned pull request is due. */
async function laterPass(id: string) {
  env.clock.offsetMs += 6 * 60_000;
  readAgainSoon(id);
  await tick();
}

/**
 * A conflicting PR whose author's session is gone, stopped for a person when the integrator's
 * take-over found commits that were never pushed (`ahead`) or the reset failed (`failed`).
 * The session's row is deleted from the database: nothing in the product deletes a session,
 * so this is the nearest thing to one that is really gone.
 */
async function stoppedAtTakeOver(
  how: "ahead" | "failed",
  mode: "software_factory" | "dark_factory" = "software_factory",
) {
  env = createFactoryEnv();
  await enable(mode);
  const { id, pr, builder } = await verifying("pending");
  await env.setStatus(item(id).reviewerSessionId as string, "idle");
  const resets: unknown[] = [];
  env.runnerAnswers["workspace.reset"] = (command) => {
    resets.push(command);
    if (how === "failed") throw new RunnerCommandError("git_failed", "checkout failed");
    return AHEAD;
  };
  env.db.db.delete(sessions).where(eq(sessions.id, builder)).run();
  expect(env.repo.find(builder)).toBeUndefined();
  pr.mergeable = "conflicting";
  await tick();
  expect(item(id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
  return { id, pr, resets };
}

describe.each(["ahead", "failed"] as const)("work stopped at a take-over (%s)", (how) => {
  it("is asked for one reset in the pass that stops it, and starts no agent", async () => {
    const w = await stoppedAtTakeOver(how);
    expect(w.resets).toHaveLength(1);
    expect(integratorStarts(w.pr)).toEqual([]);
    expect(env.inbox.find(stuckInboxId(w.id))).toMatchObject({ status: "open" });
    expect(item(w.id).note).toMatch(HELD);
  });

  it("starts no agent on later passes, also once the recheck is due", async () => {
    const w = await stoppedAtTakeOver(how);
    const started = env.starts.length;
    await tick();
    await laterPass(w.id);
    await laterPass(w.id);
    expect(env.starts).toHaveLength(started);
    expect(integratorStarts(w.pr)).toEqual([]);
    expect(w.resets).toHaveLength(1);
    expect(item(w.id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(item(w.id).note).toMatch(HELD);
    expect(env.inbox.find(stuckInboxId(w.id))).toMatchObject({ status: "open" });
  });

  it("is looked after again once the person dismisses its inbox item", async () => {
    const w = await stoppedAtTakeOver(how);
    await env.inbox.resolve(stuckInboxId(w.id), { status: "dismissed" });
    // Not before the next read of its pull request.
    await tick();
    expect(integratorStarts(w.pr)).toEqual([]);
    await laterPass(w.id);
    expect(integratorStarts(w.pr)).toHaveLength(1);
    await laterPass(w.id);
    expect(integratorStarts(w.pr)).toHaveLength(1);
  });
});

describe("work stopped for a person", () => {
  it("is held by its recorded decision in a dark factory, until that is closed", async () => {
    const w = await stoppedAtTakeOver("ahead", "dark_factory");
    const decision = stuckDecisionId(w.id);
    expect(env.inbox.find(decision)).toMatchObject({ status: "open" });
    await laterPass(w.id);
    expect(integratorStarts(w.pr)).toEqual([]);
    await env.inbox.resolve(decision, { status: "resolved" });
    await laterPass(w.id);
    expect(integratorStarts(w.pr)).toHaveLength(1);
  });

  it("is no longer held after a Retry", async () => {
    const w = await stoppedAtTakeOver("ahead");
    await laterPass(w.id);
    expect(integratorStarts(w.pr)).toEqual([]);
    env.factory.retry(env.project.id, w.id);
    expect(item(w.id)).toMatchObject({ stage: "verifying", failureKind: null });
    await tick();
    expect(integratorStarts(w.pr)).toHaveLength(1);
  });

  it("gets no rebase request while its agent is still there", async () => {
    env = createFactoryEnv();
    await enable();
    const { id, pr, builder } = await verifying("pending");
    await env.setStatus(item(id).reviewerSessionId as string, "idle");
    const loop = env.factory.data.loopOrNew(env.project.id);
    markStuck(env.factory.ctx, loop, item(id), "GitHub refused the merge three times", "Merge it");
    const before = to(builder).length;
    pr.mergeable = "conflicting";
    await tick();
    await laterPass(id);
    expect(to(builder)).toHaveLength(before);
    expect(env.starts.filter((s) => s.workKey?.startsWith("factory:integrate:"))).toEqual([]);
    expect(item(id).note).toMatch(HELD);
    // The person closes the item: the factory resolves the conflicts again, with its agent.
    await env.inbox.resolve(stuckInboxId(id), { status: "dismissed" });
    await laterPass(id);
    expect(to(builder)).toHaveLength(before + 1);
    expect(to(builder).at(-1)?.text).toMatch(/rebase/i);
  });
});
