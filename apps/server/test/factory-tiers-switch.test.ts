import {
  agentEventToNewEvent,
  type FactoryTuningPatch,
  type Session,
  type UserInput,
} from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { escalateAtCap } from "../src/services/factory/tier-apply";
import { cappedReason } from "../src/services/factory/turn-gates";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";
import { NO_QUESTIONS } from "./support/interview";

// A model per step (§15.4 rules 1 and 2), changing: a feature's builder goes from the Analyze
// tier to the Implement tier, and a factory builder gets one escalation at the round cap. The
// factory env's scripted session service has no model change and no capabilities, so this file
// gives its own env those.

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, backlogItem } = factorySteps(() => env);

const strong = { provider: "claude", model: "opus" };
const mid = { provider: "claude", model: "sonnet" };
const tiers: FactoryTuningPatch = { tiers: { strong, mid, small: null } };

interface Script {
  /** The messages the factory sent, with their `tier`. */
  sent: UserInput[];
  /** The model changes it asked for, as `[sessionId, model]`. */
  models: Array<[string, string | null]>;
}

/** The env's session service takes model changes and records messages; `live`: the provider's. */
function script(live: boolean): Script {
  const seen: Script = { sent: [], models: [] };
  const sessions = env.sessions as unknown as {
    send: (id: string, req: { input: UserInput }, from?: string) => Promise<unknown>;
    update: (id: string, req: { model?: string | null }) => Promise<unknown>;
  };
  const send = sessions.send.bind(sessions);
  sessions.send = async (id, req, from) => {
    seen.sent.push(req.input);
    return send(id, req, from);
  };
  sessions.update = async (id, req) => {
    seen.models.push([id, req.model ?? null]);
    return env.repo.update(id, (s) => ({ ...s, model: req.model ?? null }));
  };
  (env.factory.ctx.sessions as { canSwitchModel: (p: string) => boolean }).canSwitchModel = () =>
    live;
  return seen;
}

const builderOf = (id: string): Session => env.repo.get(item(id).builderSessionId as string);

/** The provider reported a context size for the session. */
function carries(sessionId: string, contextTokens: number) {
  env.store.append([
    agentEventToNewEvent(sessionId, {
      type: "usage.updated",
      threadId: "t-root",
      usage: { contextTokens },
    }),
  ]);
}

/** A feature with no analysis yet, whose builder started, and the analysis it reports. */
async function analyzed(tuning: FactoryTuningPatch, live: boolean) {
  env = createFactoryEnv();
  const seen = script(live);
  enable("software_factory", { tuning });
  const feat = env.gh.openIssue({
    projectId: env.project.id,
    title: "Add CSV export",
    author: "codefactory",
    labels: ["enhancement"],
  });
  await tick();
  const id = env.factory.data.items(env.project.id).find((i) => i.issue?.number === feat.number)
    ?.id as string;
  expect(item(id).stage).toBe("building");
  carries(builderOf(id).id, 42_000);
  const res = await env.factory.submitAnalysis(builderOf(id), {
    decision: "implement",
    summary: "Not there yet",
    spec: "An Export button that downloads CSV",
    acceptanceCriteria: ["Export downloads a CSV"],
    interview: NO_QUESTIONS,
  });
  return { id, seen, res };
}

/** The builder ended its turn after its analysis: the loop sends the implementation. */
async function handOver(id: string) {
  await env.setStatus(builderOf(id).id, "idle");
  await tick();
}

describe("a feature's builder from Analyze to Implement", () => {
  it("starts on the strong tier, then switches to mid for its implementation, recorded", async () => {
    const { id, seen, res } = await analyzed(tiers, true);
    expect(builderOf(id).model).toBe("opus");
    // Told to end its turn: the implementation starts on a turn of its own.
    expect(res.next).toMatch(/starts on its own turn/);
    await handOver(id);
    expect(seen.models).toEqual([[builderOf(id).id, "sonnet"]]);
    expect(builderOf(id).model).toBe("sonnet");
    const turn = seen.sent.at(-1);
    expect(turn?.text).toMatch(/Implement feature/);
    expect(turn?.tier).toEqual({
      step: "implement_feature",
      tier: "strong",
      ranOn: "mid",
      outcome: "chosen",
      model: "sonnet",
      contextBefore: 42_000,
    });
  });

  it("keeps the session's model, and says so, where the provider can't switch live", async () => {
    const { id, seen } = await analyzed(tiers, false);
    await handOver(id);
    expect(seen.models).toEqual([]);
    expect(builderOf(id).model).toBe("opus");
    const turn = seen.sent.at(-1);
    expect(turn?.text).toMatch(/Implement feature/);
    expect(turn?.tier).toMatchObject({
      step: "implement_feature",
      outcome: "kept",
      ranOn: "strong",
      model: "opus",
    });
    // Nothing was switched, so there is no switch to carry a context size.
    expect(turn?.tier).not.toHaveProperty("contextBefore");
  });

  it("keeps it when the mid tier is on another provider: a conversation doesn't cross", async () => {
    const other = { tiers: { strong, mid: { provider: "codex", model: "mini" }, small: null } };
    const { id, seen } = await analyzed(other, true);
    await handOver(id);
    expect(seen.models).toEqual([]);
    expect(seen.sent.at(-1)?.tier).toMatchObject({ outcome: "kept", model: "opus" });
  });

  it("carries on in the same turn, as before, when no mid tier is set", async () => {
    const { id, seen, res } = await analyzed({ tiers: { strong, mid: null, small: null } }, true);
    expect(res.next).toMatch(/Implement feature/);
    expect(res.next).not.toMatch(/starts on its own turn/);
    await handOver(id);
    expect(seen.models).toEqual([]);
    expect(seen.sent.filter((m) => m.tier)).toEqual([]);
  });

  it("carries on in the same turn when the factory set no tier at all", async () => {
    const { id, seen, res } = await analyzed({}, true);
    expect(res.next).toMatch(/Implement feature/);
    await handOver(id);
    expect(seen.models).toEqual([]);
    expect(seen.sent.filter((m) => m.tier)).toEqual([]);
  });
});

describe("a factory builder's one escalation at the round cap", () => {
  /** A feature already analyzed: its builder started on the mid tier. */
  async function onMid(tuning: FactoryTuningPatch, live: boolean) {
    env = createFactoryEnv();
    const seen = script(live);
    enable("software_factory", { tuning });
    const created = backlogItem();
    await tick();
    carries(builderOf(created.id).id, 31_000);
    return { session: builderOf(created.id), seen };
  }

  it("runs once on the next tier up, recording the switch and the context before it", async () => {
    const { session, seen } = await onMid(tiers, true);
    expect(session.model).toBe("sonnet");
    const tier = await escalateAtCap(env.factory.ctx, session);
    expect(seen.models).toEqual([[session.id, "opus"]]);
    expect(tier).toEqual({
      step: "gate_fix",
      tier: "mid",
      ranOn: "strong",
      outcome: "escalated",
      model: "opus",
      contextBefore: 31_000,
    });
  });

  it("still gets its one round on the model it has where the provider can't switch", async () => {
    const { session, seen } = await onMid(tiers, false);
    const tier = await escalateAtCap(env.factory.ctx, session);
    expect(seen.models).toEqual([]);
    expect(tier).toMatchObject({ outcome: "kept", ranOn: "mid", model: "sonnet" });
    expect(tier).not.toHaveProperty("contextBefore");
  });

  it("does nothing when no tier is set above, or the tiers are off", async () => {
    const noStrong = await onMid({ tiers: { strong: null, mid, small: null } }, true);
    expect(await escalateAtCap(env.factory.ctx, noStrong.session)).toBeNull();
    expect(noStrong.seen.models).toEqual([]);
  });

  it("skips an unset tier to the next one set above", async () => {
    // A docs change or a bug builds on small: with mid unset, it goes to strong.
    env = createFactoryEnv();
    const seen = script(true);
    enable("software_factory", { tuning: { tiers: { strong, mid: null, small: mid } } });
    const bug = env.factory.data.createItem({
      projectId: env.project.id,
      workKey: "issue:9",
      title: "Fix the counter",
      summary: "It is off by one",
      source: "issue",
      stage: "backlog",
      type: "docs",
      score: null,
      acceptanceCriteria: ["Fixed"],
      issue: { number: 9, url: "https://github.com/acme/app/issues/9", title: "Fix" },
    });
    await tick();
    const builder = builderOf(bug.id);
    carries(builder.id, 12_000);
    const tier = await escalateAtCap(env.factory.ctx, builder);
    expect(seen.models.at(-1)).toEqual([builder.id, "opus"]);
    expect(tier).toMatchObject({ tier: "small", ranOn: "strong", outcome: "escalated" });
  });

  it("records that nothing was set above, and says so when the item stops", async () => {
    const { session, seen } = await onMid({ tiers: { strong: null, mid, small: null } }, true);
    // The env's scripted sessions carry no checks; a real builder's always do.
    env.repo.update(session.id, (s) => ({
      ...s,
      checks: { commands: [{ command: "pnpm test" }], untilPass: true, maxRounds: 3 },
    }));
    expect(await escalateAtCap(env.factory.ctx, session)).toBeNull();
    expect(seen.models).toEqual([]);
    const stopped = env.repo.get(session.id);
    expect(stopped.checks?.escalationSkipped).toBe(true);
    expect(cappedReason(stopped)).toMatch(/no tier above its own is set, so it did not escalate/);
  });

  it("does nothing when the factory's tiers are switched off", async () => {
    const off = await onMid({ ...tiers, tiersEnabled: false }, true);
    expect(await escalateAtCap(env.factory.ctx, off.session)).toBeNull();
    expect(off.seen.models).toEqual([]);
  });

  it("never reaches a session a person started", async () => {
    const { session, seen } = await onMid(tiers, true);
    const theirs = { ...session, startedBy: { kind: "user" } } as Session;
    expect(await escalateAtCap(env.factory.ctx, theirs)).toBeNull();
    expect(seen.models).toEqual([]);
  });
});
