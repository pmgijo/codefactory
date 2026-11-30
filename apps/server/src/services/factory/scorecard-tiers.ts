import {
  type FactoryItem,
  type FactoryItemCost,
  type FactoryScorecard,
  MODEL_TIER_ORDER,
  type ModelPrice,
  type ModelTier,
  type SwitchedTurn,
  type TierScorecardRow,
  TierStep,
  type TurnTier,
} from "@codefactory/contracts";
import type { RecordedTurnTier } from "../sessions/turn-tiers";
import { findPrice, priceTokens } from "../usage/prices";
import type { LedgerTurn } from "./item-cost";
import { median, revertedAt } from "./stats";

/**
 * The scorecard per tier and per step (§15.4, "Measuring"): the same finished work as the rows
 * by builder and reviewer, read from the tier each turn recorded (`UserInput.tier`), never from
 * a model's name. How it counts:
 *
 * - **Turns and their cost** go to the tier the turn ran on when it was `chosen` or `escalated`.
 *   A turn with no record, or recorded `unset` or `kept`, ran on the role's or the session's
 *   model and goes to the row with no tier. In the step list each recorded turn goes to its
 *   step; turns with no record have no step and appear only in the tier list.
 * - **An item's outcome** (finished, merged, first pass, revise rounds, reverts, time to merge)
 *   counts once, under the tier of its last implementation turn (`implement_feature` or
 *   `implement_small`, by when the turn started), and in the step list under that turn's step.
 *   An item with no recorded implementation turn counts under no tier and no step.
 * - **Cost per merge** is what the row's items cost all told, per merge; `costUsd` is split by
 *   each turn's own tier. So an item built on `mid` whose gate fixes ran on `small` puts its
 *   gate fixes' cost on `small`, and its whole cost into `mid`'s cost per merge.
 */

const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** The switched turns a scorecard lists, newest first: enough to read a threshold from. */
export const SWITCHED_TURNS_SHOWN = 50;

type Outcome = "merged" | "failed";

/** One counted item and how it finished. */
export interface CountedItem {
  item: FactoryItem;
  outcome: Outcome;
}

/** What the per-tier rows need, all of the counted items. */
export interface TierFacts {
  /** The ledger turns of each item, by item id (`itemTurns`). */
  turns: ReadonlyMap<string, LedgerTurn[]>;
  /** The tiers recorded on each item's turns, by item id. */
  recorded: ReadonlyMap<string, RecordedTurnTier[]>;
  /** What each item cost, by item id (`itemCosts`). */
  costs: ReadonlyMap<string, FactoryItemCost>;
  /** The user's price overrides, for a switched turn's input cost. */
  prices: ModelPrice[];
}

interface Tally {
  turns: number;
  escalated: number;
  kept: number;
  unset: number;
  inputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
  estimatedUsd: number;
  unpricedTurns: number;
  merged: number;
  failed: number;
  firstPass: number;
  reviseRounds: number;
  reverted: number;
  durations: number[];
  itemCostUsd: number;
}

const emptyTally = (): Tally => ({
  turns: 0,
  escalated: 0,
  kept: 0,
  unset: 0,
  inputTokens: 0,
  cacheReadTokens: 0,
  costUsd: 0,
  estimatedUsd: 0,
  unpricedTurns: 0,
  merged: 0,
  failed: 0,
  firstPass: 0,
  reviseRounds: 0,
  reverted: 0,
  durations: [],
  itemCostUsd: 0,
});

/** One turn of an item: its ledger row, its record, or both. */
interface TurnFact {
  ledger: LedgerTurn | null;
  record: RecordedTurnTier | null;
}

/** The tier a turn ran on, or null when it ran on the role's or the session's model. */
export function tierRanOn(record: TurnTier | null | undefined): ModelTier | null {
  if (!record) return null;
  return record.outcome === "chosen" || record.outcome === "escalated" ? record.ranOn : null;
}

const tokensOf = (t: LedgerTurn) =>
  t.inputTokens + t.outputTokens + t.cacheReadTokens + t.cacheWriteTokens;

/** An item's turns: ledger rows joined with their records by session and turn. */
function turnsOfItem(ledger: LedgerTurn[], recorded: RecordedTurnTier[]): TurnFact[] {
  const records = new Map(recorded.map((r) => [`${r.sessionId}\u0000${r.turnId}`, r]));
  const out: TurnFact[] = [];
  for (const t of ledger) {
    const key = t.turnId === undefined ? null : `${t.sessionId}\u0000${t.turnId}`;
    const record = key ? (records.get(key) ?? null) : null;
    if (key) records.delete(key);
    out.push({ ledger: t, record });
  }
  // Recorded turns that used nothing still count as turns.
  for (const record of records.values()) out.push({ ledger: null, record });
  return out;
}

function addTurn(tally: Tally, turn: TurnFact): void {
  tally.turns++;
  const outcome = turn.record?.tier.outcome;
  if (outcome === "escalated") tally.escalated++;
  if (outcome === "kept") tally.kept++;
  if (outcome === undefined || outcome === "unset") tally.unset++;
  const t = turn.ledger;
  if (!t) return;
  tally.inputTokens += t.inputTokens;
  tally.cacheReadTokens += t.cacheReadTokens;
  tally.costUsd += t.costUsd;
  if (t.costSource === "estimated") tally.estimatedUsd += t.costUsd;
  if (t.costSource === "unpriced" && tokensOf(t) > 0) tally.unpricedTurns++;
}

function addItem(tally: Tally, { item, outcome }: CountedItem, cost: number): void {
  tally.reviseRounds += item.attempts;
  tally.itemCostUsd += cost;
  if (outcome === "failed") {
    tally.failed++;
    return;
  }
  const reverted = revertedAt(item) !== null;
  tally.merged++;
  if (item.attempts === 0 && !reverted) tally.firstPass++;
  if (reverted) tally.reverted++;
  tally.durations.push(
    Math.max(0, Date.parse(item.mergedAt as string) - Date.parse(item.createdAt)),
  );
}

function toRow(tier: ModelTier | null, step: TierStep | null, t: Tally): TierScorecardRow {
  return {
    tier,
    step,
    turns: t.turns,
    escalated: t.escalated,
    kept: t.kept,
    unset: t.unset,
    inputTokens: t.inputTokens,
    cacheReadTokens: t.cacheReadTokens,
    costUsd: round(t.costUsd),
    estimatedUsd: round(t.estimatedUsd),
    unpricedTurns: t.unpricedTurns,
    finished: t.merged + t.failed,
    merged: t.merged,
    firstPass: t.firstPass,
    reviseRounds: t.reviseRounds,
    costPerMergeUsd: t.merged > 0 ? round(t.itemCostUsd / t.merged) : null,
    failed: t.failed,
    reverted: t.reverted,
    medianMergeMs: median(t.durations),
  };
}

const IMPLEMENT: ReadonlySet<TierStep> = new Set(["implement_feature", "implement_small"]);

/** The item's last implementation turn as recorded (by when it started), or null. */
export function lastImplementTurn(recorded: RecordedTurnTier[]): RecordedTurnTier | null {
  let last: RecordedTurnTier | null = null;
  for (const r of recorded) {
    if (IMPLEMENT.has(r.tier.step) && (!last || r.startedAt >= last.startedAt)) last = r;
  }
  return last;
}

/** A switched turn's input read from its ledger row, priced from the table (null: no price). */
function switchedTurn(record: RecordedTurnTier, ledger: LedgerTurn | null, prices: ModelPrice[]) {
  const t = record.tier;
  const input = ledger?.inputTokens ?? 0;
  const cacheRead = ledger?.cacheReadTokens ?? 0;
  const cacheWrite = ledger?.cacheWriteTokens ?? 0;
  const model = ledger?.model ?? t.model;
  const price = ledger && model ? findPrice(ledger.provider, model, prices) : null;
  const turn: SwitchedTurn = {
    sessionId: record.sessionId,
    turnId: record.turnId,
    step: t.step,
    ranOn: t.ranOn,
    outcome: t.outcome,
    model: t.model,
    contextBefore: t.contextBefore ?? 0,
    cacheReadTokens: cacheRead,
    fullPriceTokens: input + cacheWrite,
    inputCostUsd: price
      ? priceTokens(
          {
            inputTokens: input,
            outputTokens: 0,
            cacheReadTokens: cacheRead,
            cacheWriteTokens: cacheWrite,
            reasoningTokens: 0,
          },
          price,
        )
      : null,
  };
  return { turn, at: record.startedAt };
}

/** The tier list: strong, mid, small, then the turns on the role's model. */
const TIER_ROWS: Array<ModelTier | null> = [...[...MODEL_TIER_ORDER].reverse(), null];

/**
 * The per-tier and per-step rows and the switched turns over the counted items (the same work
 * the rows by builder and reviewer count). Rows with neither turns nor finished work are left
 * out, so the lists are empty until something finished.
 */
export function tierScorecard(
  counted: CountedItem[],
  facts: TierFacts,
): Required<Pick<FactoryScorecard, "tiers" | "steps" | "switched">> {
  const byTier = new Map<ModelTier | null, Tally>();
  const byStep = new Map<TierStep, Tally>();
  const tallyOf = <K>(map: Map<K, Tally>, key: K) => {
    const found = map.get(key);
    if (found) return found;
    const t = emptyTally();
    map.set(key, t);
    return t;
  };
  const switched: Array<{ turn: SwitchedTurn; at: string }> = [];
  for (const c of counted) {
    const recorded = facts.recorded.get(c.item.id) ?? [];
    for (const turn of turnsOfItem(facts.turns.get(c.item.id) ?? [], recorded)) {
      addTurn(tallyOf(byTier, tierRanOn(turn.record?.tier)), turn);
      if (turn.record) addTurn(tallyOf(byStep, turn.record.tier.step), turn);
      if (turn.record?.tier.contextBefore !== undefined) {
        switched.push(switchedTurn(turn.record, turn.ledger, facts.prices));
      }
    }
    const cost = facts.costs.get(c.item.id)?.usd ?? 0;
    const implement = lastImplementTurn(recorded);
    addItem(tallyOf(byTier, tierRanOn(implement?.tier)), c, cost);
    if (implement) addItem(tallyOf(byStep, implement.tier.step), c, cost);
  }
  return {
    tiers: TIER_ROWS.flatMap((tier) => {
      const t = byTier.get(tier);
      return t ? [toRow(tier, null, t)] : [];
    }),
    steps: TierStep.options.flatMap((step) => {
      const t = byStep.get(step);
      return t ? [toRow(null, step, t)] : [];
    }),
    switched: switched
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
      .slice(0, SWITCHED_TURNS_SHOWN)
      .map((s) => s.turn),
  };
}
