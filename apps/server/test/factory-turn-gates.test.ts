import type { LastCheckRun, SessionChecks } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { BUILDER_NUDGE } from "../src/services/factory/prompts";
import { changesCode } from "../src/services/factory/turn-gates";
import { roundAfter, withRound } from "../src/services/sessions/checks";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * Turn gates for builders (§10.1): the building step and the checks loop share one builder. The
 * step waits while gates run or fail, sends nothing that would start the round count again, and
 * stops the item at the cap; `create_pull_request` refuses on red.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, later, enable, backlogItem } = factorySteps(() => env);

const GATES: SessionChecks = {
  commands: [{ command: "pnpm lint", name: "Lint" }, { command: "pnpm typecheck" }],
  untilPass: true,
  maxRounds: 3,
};
const FAILED: LastCheckRun = { failing: ["Lint"], detail: "Lint failed (exit 1)" };

/** A builder at work on a queued feature, with turn gates on its session. */
async function building(checks: SessionChecks = GATES) {
  env = createFactoryEnv();
  await enable();
  const { id } = backlogItem();
  await tick();
  const builder = item(id).builderSessionId as string;
  env.repo.update(builder, (s) => ({ ...s, checks }));
  return { id, builder };
}
const setChecks = (sessionId: string, patch: Partial<SessionChecks>) =>
  env.repo.update(sessionId, (s) => ({ ...s, checks: { ...GATES, ...s.checks, ...patch } }));
const messagesTo = (sessionId: string) => env.messages.filter((m) => m.sessionId === sessionId);

describe("the building step while gates run or fail", () => {
  it("waits on a check run in flight: no reminder, and no idle failure", async () => {
    const { id, builder } = await building();
    await env.setStatus(builder, "idle");
    env.checking.add(builder);
    const before = messagesTo(builder).length;
    await tick();
    later(60 * 60_000);
    await tick();
    expect(messagesTo(builder)).toHaveLength(before);
    expect(item(id)).toMatchObject({ stage: "building", note: "Gates running" });
  });

  it("sends nothing while the builder's own gates fail and rounds are left", async () => {
    const { id, builder } = await building();
    await env.setStatus(builder, "idle");
    setChecks(builder, { round: 1, lastRun: FAILED });
    const before = messagesTo(builder).length;
    await tick();
    expect(messagesTo(builder)).toHaveLength(before);
    expect(item(id)).toMatchObject({
      stage: "building",
      note: "Gates failed: the builder is fixing them",
    });
    // The round count is as the loop left it: nothing the step did started it again.
    expect(env.repo.get(builder).checks?.round).toBe(1);
  });

  it("stops the item for Retry at the round cap, with the gate's output, as a failure", async () => {
    const { id, builder } = await building();
    await env.setStatus(builder, "idle");
    setChecks(builder, { round: 3, capReached: true, lastRun: FAILED });
    await tick();
    expect(item(id)).toMatchObject({
      stage: "failed",
      failureKind: "checks",
      reason: "The gates still fail after 3 fix rounds: Lint failed (exit 1)",
    });
    // It counts toward the loop's pause, like any failed check.
    expect(env.factory.data.loopOrNew(env.project.id).consecutiveFailures).toBe(1);
    expect(messagesTo(builder).map((m) => m.text)).not.toContain(BUILDER_NUDGE);
  });

  it("reminds the builder as before once its gates pass and no pull request is open", async () => {
    const { id, builder } = await building();
    await env.setStatus(builder, "idle");
    setChecks(builder, { lastRun: { failing: [] } });
    await tick();
    expect(messagesTo(builder).at(-1)?.text).toBe(BUILDER_NUDGE);
    expect(item(id).stage).toBe("building");
  });

  it("changes nothing for a builder with the loop off", async () => {
    const { builder } = await building({ ...GATES, untilPass: false, lastRun: FAILED });
    await env.setStatus(builder, "idle");
    await tick();
    expect(messagesTo(builder).at(-1)?.text).toBe(BUILDER_NUDGE);
  });
});

describe("the round count across the factory's messages", () => {
  it("gives a revise round fresh rounds, and keeps the count for the loop's own messages", () => {
    const capped: SessionChecks = { ...GATES, round: 3, capReached: true, lastRun: FAILED };
    // A revise message is the factory's: the count starts again and the cap is lifted.
    const revise = roundAfter({ text: "Fix the review's findings", attachments: [] }, "factory");
    expect(revise).toBe(0);
    const fresh = withRound(capped, revise);
    expect(fresh.round).toBeUndefined();
    expect(fresh.capReached).toBeUndefined();
    // The loop's own message carries its round, and CodeFactory's other messages keep the count.
    const own = { text: "x", attachments: [], from: "codefactory" as const };
    expect(roundAfter({ ...own, checksRound: 2 }, "codefactory")).toBe(2);
    expect(roundAfter(own, "codefactory")).toBeUndefined();
  });
});

describe("opening a pull request on red", () => {
  it("refuses a builder whose last gate run failed, naming the gate", async () => {
    const { builder } = await building();
    setChecks(builder, { lastRun: { failing: ["Lint", "pnpm typecheck"] } });
    const refusal = (() => {
      try {
        env.factory.assertMayOpenPr(builder);
        return null;
      } catch (error) {
        return error as { code?: string; status?: number; message: string };
      }
    })();
    expect(refusal).toMatchObject({ code: "gates_failing", status: 409 });
    expect(refusal?.message).toContain("Lint, pnpm typecheck still fail after your last turn");
  });

  it("allows it when the last run that ran passed, however many turns ago", async () => {
    const { builder } = await building();
    setChecks(builder, { lastRun: { failing: [], checkpoint: 2 } });
    expect(() => env.factory.assertMayOpenPr(builder)).not.toThrow();
    // No run yet at all (the first turn changed nothing): not treated as red.
    setChecks(builder, { lastRun: undefined });
    expect(() => env.factory.assertMayOpenPr(builder)).not.toThrow();
  });

  it("never refuses a project without turn gates, or a session with the loop off", async () => {
    const { builder } = await building({ ...GATES, untilPass: false, lastRun: FAILED });
    expect(() => env.factory.assertMayOpenPr(builder)).not.toThrow();
    env.repo.update(builder, (s) => ({
      ...s,
      checks: { ...GATES, commands: [{ command: "pnpm test", stage: "pr" }], lastRun: FAILED },
    }));
    expect(() => env.factory.assertMayOpenPr(builder)).not.toThrow();
    env.repo.update(builder, (s) => ({ ...s, checks: null }));
    expect(() => env.factory.assertMayOpenPr(builder)).not.toThrow();
  });
});

describe("when a builder's gates run", () => {
  it("not while it reproduces or analyzes, or while its spec is held", async () => {
    const { id, builder } = await building();
    const session = () => env.repo.get(builder);
    expect(changesCode(item(id))).toBe(true);
    expect(env.factory.gatesRunAfterTurn(session())).toBe(true);
    env.factory.data.updateItem(id, (i) => ({ ...i, investigation: null }));
    expect(env.factory.gatesRunAfterTurn(session())).toBe(false);
    env.factory.data.updateItem(id, (i) => ({ ...i, type: "docs" }));
    expect(env.factory.gatesRunAfterTurn(session())).toBe(true);
  });

  it("always for a session that builds no factory item", async () => {
    const { builder } = await building();
    const stranger = { ...env.repo.get(builder), id: "someone-else" };
    expect(env.factory.gatesRunAfterTurn(stranger)).toBe(true);
  });
});
