import {
  type AgentEvent,
  agentEventToNewEvent,
  type FactoryItem,
  type FactoryItemCost,
  FactoryScorecard,
  type TurnTier,
} from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { LedgerTurn } from "../src/services/factory/item-cost";
import { type CountedItem, tierScorecard } from "../src/services/factory/scorecard-tiers";
import { FACTORY_STARTER } from "../src/services/factory/sessions";
import type { RecordedTurnTier } from "../src/services/sessions/turn-tiers";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * The scorecard per tier and per step (§15.4, 2d-iv): read from the tier each turn recorded,
 * never from a model's name; an item counts under the tier of its last implementation turn,
 * and each turn's cost under its own tier.
 */

const HOUR = 60 * 60 * 1000;
const T0 = Date.parse("2026-11-14T00:00:00.000Z");
const at = (h: number) => new Date(T0 + h * HOUR).toISOString();

/** A finished item: only the fields the tier rows read. */
const done = (id: string, patch: Partial<FactoryItem> = {}): CountedItem => ({
  item: {
    id,
    attempts: 0,
    stage: "merged",
    createdAt: at(0),
    mergedAt: at(2),
    finishedAt: at(2),
    nudges: {},
    ...patch,
  } as FactoryItem,
  outcome: patch.stage === "failed" ? "failed" : "merged",
});

const ledger = (
  sessionId: string,
  turnId: string,
  usd: number,
  patch: Partial<LedgerTurn> = {},
): LedgerTurn => ({
  sessionId,
  turnId,
  provider: "claude",
  model: "claude-opus-5-5",
  ts: at(1),
  inputTokens: 1_000,
  outputTokens: 100,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: usd,
  costSource: "estimated",
  ...patch,
});

const record = (
  sessionId: string,
  turnId: string,
  hour: number,
  tier: Omit<TurnTier, "model"> & { model?: string | null },
): RecordedTurnTier => ({
  sessionId,
  turnId,
  startedAt: at(hour),
  tier: { model: null, ...tier },
});

const cost = (usd: number): FactoryItemCost => ({
  usd,
  tokens: 0,
  estimatedUsd: usd,
  unpricedTurns: 0,
  turns: 1,
  sessions: 1,
  apiEquivalent: false,
  cap: null,
});

const facts = (o: {
  turns?: Record<string, LedgerTurn[]>;
  recorded?: Record<string, RecordedTurnTier[]>;
  costs?: Record<string, number>;
}) => ({
  turns: new Map(Object.entries(o.turns ?? {})),
  recorded: new Map(Object.entries(o.recorded ?? {})),
  costs: new Map(Object.entries(o.costs ?? {}).map(([k, v]) => [k, cost(v)])),
  prices: [],
});

describe("the scorecard per tier and per step", () => {
  it("puts every turn with no record under no tier, and lists no step", () => {
    const rows = tierScorecard(
      [done("a"), done("b", { stage: "failed", mergedAt: null, attempts: 2 })],
      facts({
        turns: { a: [ledger("s1", "u1", 1), ledger("s1", "u2", 0.5)], b: [ledger("s2", "u1", 2)] },
        costs: { a: 1.5, b: 2 },
      }),
    );
    expect(rows.tiers).toEqual([
      expect.objectContaining({
        tier: null,
        step: null,
        turns: 3,
        unset: 3,
        escalated: 0,
        kept: 0,
        costUsd: 3.5,
        estimatedUsd: 3.5,
        finished: 2,
        merged: 1,
        failed: 1,
        firstPass: 1,
        reviseRounds: 2,
        reverted: 0,
        medianMergeMs: 2 * HOUR,
        // Failures cost too: the whole cost of the row's work per merge.
        costPerMergeUsd: 3.5,
      }),
    ]);
    expect(rows.steps).toEqual([]);
    expect(rows.switched).toEqual([]);
  });

  it("splits a turn's cost by its own tier and counts the item under its last implementation turn", () => {
    const recorded = [
      record("b1", "u1", 1, {
        step: "implement_feature",
        tier: "mid",
        ranOn: "mid",
        outcome: "chosen",
      }),
      record("b1", "u2", 2, { step: "gate_fix", tier: "small", ranOn: "small", outcome: "chosen" }),
      // A second implementation turn later (a revise round), on small: the item counts there.
      record("b1", "u3", 3, {
        step: "implement_small",
        tier: "small",
        ranOn: "small",
        outcome: "chosen",
      }),
      // The review kept the session's model: it ran on the role's model, not a tier.
      record("r1", "u1", 4, { step: "review", tier: "strong", ranOn: "strong", outcome: "kept" }),
    ];
    const rows = tierScorecard(
      [done("x", { attempts: 1 })],
      facts({
        turns: {
          x: [
            ledger("b1", "u1", 4),
            ledger("b1", "u2", 0.5),
            ledger("b1", "u3", 0.25),
            ledger("r1", "u1", 1),
            // A turn with no record (the opening brief before tiers): no tier.
            ledger("b1", "u0", 2),
          ],
        },
        recorded: { x: recorded },
        costs: { x: 7.75 },
      }),
    );
    const tier = (t: string | null) => rows.tiers.find((r) => r.tier === t);
    expect(rows.tiers.map((r) => r.tier)).toEqual(["mid", "small", null]);
    expect(tier("mid")).toMatchObject({ turns: 1, costUsd: 4, finished: 0, merged: 0 });
    expect(tier("small")).toMatchObject({
      turns: 2,
      costUsd: 0.75,
      finished: 1,
      merged: 1,
      reviseRounds: 1,
      firstPass: 0,
      // The item's whole cost, per merge, whatever tier each turn ran on.
      costPerMergeUsd: 7.75,
    });
    expect(tier(null)).toMatchObject({ turns: 2, kept: 1, unset: 1, costUsd: 3, finished: 0 });
    // The steps keep the order of the flow; the item counts under its last implementation step.
    expect(rows.steps.map((r) => [r.step, r.turns, r.costUsd, r.finished])).toEqual([
      ["implement_feature", 1, 4, 0],
      ["implement_small", 1, 0.25, 1],
      ["gate_fix", 1, 0.5, 0],
      ["review", 1, 1, 0],
    ]);
    expect(rows.steps.every((r) => r.tier === null)).toBe(true);
  });

  it("counts an escalated gate-fix round under the tier it ran on and on its step", () => {
    const rows = tierScorecard(
      [done("g")],
      facts({
        turns: { g: [ledger("b", "u1", 0.1), ledger("b", "u2", 0.1), ledger("b", "u3", 0.6)] },
        recorded: {
          g: [
            record("b", "u1", 1, {
              step: "gate_fix",
              tier: "small",
              ranOn: "small",
              outcome: "chosen",
            }),
            record("b", "u2", 2, {
              step: "gate_fix",
              tier: "small",
              ranOn: "small",
              outcome: "chosen",
            }),
            record("b", "u3", 3, {
              step: "gate_fix",
              tier: "small",
              ranOn: "mid",
              outcome: "escalated",
            }),
          ],
        },
      }),
    );
    expect(rows.steps).toEqual([
      expect.objectContaining({ step: "gate_fix", turns: 3, escalated: 1, costUsd: 0.8 }),
    ]);
    expect(rows.tiers.find((r) => r.tier === "mid")).toMatchObject({ turns: 1, escalated: 1 });
    expect(rows.tiers.find((r) => r.tier === "small")).toMatchObject({ turns: 2, escalated: 0 });
    // No implementation turn recorded: the item counts under no tier.
    expect(rows.tiers.find((r) => r.tier === null)).toMatchObject({ turns: 0, finished: 1 });
  });

  it("lists a switched turn with its input from the ledger, priced from the table", () => {
    const rows = tierScorecard(
      [done("s")],
      facts({
        turns: {
          s: [
            ledger("b", "u4", 0.2, {
              model: "claude-haiku-5-5",
              inputTokens: 40_000,
              cacheWriteTokens: 2_000,
              cacheReadTokens: 500,
            }),
          ],
        },
        recorded: {
          s: [
            record("b", "u4", 5, {
              step: "gate_fix",
              tier: "small",
              ranOn: "small",
              outcome: "chosen",
              model: "claude-haiku-5-5",
              contextBefore: 41_500,
            }),
            // Switched, but its turn used nothing yet: listed with nothing priced.
            record("b", "u5", 6, {
              step: "review",
              tier: "strong",
              ranOn: "strong",
              outcome: "chosen",
              model: "claude-opus-5-5",
              contextBefore: 60_000,
            }),
          ],
        },
      }),
    );
    expect(rows.switched).toEqual([
      expect.objectContaining({ turnId: "u5", contextBefore: 60_000, inputCostUsd: null }),
      {
        sessionId: "b",
        turnId: "u4",
        step: "gate_fix",
        ranOn: "small",
        outcome: "chosen",
        model: "claude-haiku-5-5",
        contextBefore: 41_500,
        cacheReadTokens: 500,
        fullPriceTokens: 42_000,
        // Haiku 5.5: $0.1 input, $0.01 cache read, $0.125 cache write per million.
        inputCostUsd: 0.004255,
      },
    ]);
    expect(rows.tiers.find((r) => r.tier === "strong")).toMatchObject({ turns: 1, costUsd: 0 });
  });
});

describe("the tier rows over the factory's store, transcripts and ledger", () => {
  let env: FactoryEnv;
  afterEach(() => env?.close());
  const { enable, backlogItem } = factorySteps(() => env);

  it("joins each turn to the tier its message recorded, and leaves a person's message out", async () => {
    env = createFactoryEnv({ providers: ["claude"] });
    await enable();
    const created = backlogItem("Add a counter", 7);
    const res = await env.sessions.start({
      projectId: env.project.id,
      role: "agent",
      startedBy: FACTORY_STARTER,
      workKey: "issue:7",
      provider: "claude",
    } as Parameters<FactoryEnv["sessions"]["start"]>[0]);
    if (res.status !== "started") throw new Error("not started");
    const builder = res.sessionId;
    const turn = (turnId: string, tier: TurnTier | undefined, from?: "factory") => {
      const item = {
        id: `${builder}-${turnId}`,
        status: "completed" as const,
        kind: "user_message" as const,
        input: {
          text: "Go",
          attachments: [],
          ...(from ? { from } : {}),
          ...(tier ? { tier } : {}),
        },
      };
      const events = [
        { type: "turn.started", threadId: "t-root", turnId },
        { type: "item.started", threadId: "t-root", turnId, item },
        { type: "item.completed", threadId: "t-root", turnId, item },
        { type: "turn.completed", threadId: "t-root", turnId },
      ] as AgentEvent[];
      env.store.append(events.map((e) => agentEventToNewEvent(builder, e)));
    };
    env.store.append([
      agentEventToNewEvent(builder, { type: "thread.started", thread: { id: "t-root" } }),
    ]);
    turn(
      "u1",
      {
        step: "implement_small",
        tier: "small",
        ranOn: "small",
        outcome: "chosen",
        model: "claude-haiku-5-5",
        contextBefore: 30_000,
      },
      "factory",
    );
    turn("u2", undefined);
    const now = env.now().toISOString();
    env.factory.data.updateItem(created.id, (i) => ({
      ...i,
      stage: "merged",
      builderSessionId: builder,
      builderProvider: "claude",
      mergedAt: now,
      finishedAt: now,
    }));
    for (const [turnId, usd] of [
      ["u1", 0.25],
      ["u2", 1],
    ] as const) {
      env.ledger.push({ ...ledger(builder, turnId, usd), model: "claude-haiku-5-5", ts: now });
    }

    const card = await env.factory.scorecard(env.project.id, 30);
    expect(FactoryScorecard.parse(card)).toEqual(card);
    expect(card.tiers?.map((r) => [r.tier, r.turns, r.costUsd, r.merged])).toEqual([
      ["small", 1, 0.25, 1],
      [null, 1, 1, 0],
    ]);
    expect(card.steps?.map((r) => [r.step, r.turns, r.merged])).toEqual([
      ["implement_small", 1, 1],
    ]);
    expect(card.switched).toEqual([
      expect.objectContaining({ turnId: "u1", contextBefore: 30_000, fullPriceTokens: 1_000 }),
    ]);
    // The rows by builder are as they were.
    expect(card.builders[0]).toMatchObject({ merged: 1, costUsd: 1.25 });
  });
});
