import type {
  FactoryScorecard,
  ModelTier,
  ScorecardDays,
  SwitchedTurn,
  TierScorecardRow,
  TierStep,
} from "@codefactory/contracts";

/**
 * The mock client's scorecard per tier and per step (§15.4): the same month of work as the rows
 * by builder and reviewer (over 30 days the finished, merged and failed counts add up to theirs),
 * with tiers set for features, small work and gate fixes, and a few switched turns.
 */

const HOUR = 60 * 60 * 1000;

/**
 * Per 30 days: turns, escalated, kept, unset, $ of the turns, finished, merged, first pass,
 * revise rounds, reverted, cost per merge, hours to merge.
 */
type Figures = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number | null,
  number | null,
];

const TIERS: Array<[ModelTier | null, Figures]> = [
  ["strong", [40, 0, 0, 0, 58.4, 0, 0, 0, 0, 0, null, null]],
  ["mid", [46, 3, 0, 0, 31.2, 12, 11, 8, 5, 1, 3.9, 3.6]],
  ["small", [58, 0, 0, 0, 4.1, 10, 9, 6, 6, 0, 1.1, 2.1]],
  [null, [30, 0, 4, 26, 22.5, 19, 16, 9, 12, 1, 5.2, 4.4]],
];

const STEPS: Array<[TierStep, Figures]> = [
  ["analyze", [12, 0, 0, 0, 21.0, 0, 0, 0, 0, 0, null, null]],
  ["implement_feature", [22, 0, 0, 0, 26.4, 12, 11, 8, 5, 1, 3.9, 3.6]],
  ["implement_small", [14, 0, 0, 0, 2.2, 10, 9, 6, 6, 0, 1.1, 2.1]],
  ["gate_fix", [47, 3, 0, 0, 6.7, 0, 0, 0, 0, 0, null, null]],
  ["review", [28, 0, 4, 0, 37.4, 0, 0, 0, 0, 0, null, null]],
];

const scale = (n: number, days: ScorecardDays) => Math.round((n * days) / 30);

function row(
  tier: ModelTier | null,
  step: TierStep | null,
  f: Figures,
  days: ScorecardDays,
): TierScorecardRow {
  const [turns, escalated, kept, unset, usd, finished, merged, first, rounds, reverted] = f;
  const [, , , , , , , , , , perMerge, hours] = f;
  const costUsd = Math.round(((usd * days) / 30) * 100) / 100;
  const m = scale(merged, days);
  return {
    tier,
    step,
    turns: scale(turns, days),
    escalated: scale(escalated, days),
    kept: scale(kept, days),
    unset: scale(unset, days),
    inputTokens: Math.round(costUsd * 120_000),
    cacheReadTokens: Math.round(costUsd * 900_000),
    costUsd,
    estimatedUsd: costUsd,
    unpricedTurns: 0,
    finished: scale(finished, days),
    merged: m,
    firstPass: Math.min(m, scale(first, days)),
    reviseRounds: scale(rounds, days),
    costPerMergeUsd: m > 0 ? perMerge : null,
    failed: scale(finished, days) - m,
    reverted: Math.min(m, scale(reverted, days)),
    medianMergeMs: m > 0 && hours !== null ? hours * HOUR : null,
  };
}

const SWITCHED: SwitchedTurn[] = [
  ["gate_fix", "small", "chosen", "claude-haiku-5-5", 38_400, 0, 39_100, 0.0041],
  ["gate_fix", "mid", "escalated", "claude-sonnet-5-5", 61_200, 0, 62_000, 0.124],
  ["review", "strong", "chosen", "gpt-6.1-sol", 24_800, 0, 25_300, 0.0506],
  ["implement_small", "small", "chosen", "claude-haiku-5-5", 12_100, 3_000, 9_800, 0.001],
  ["gate_fix", "small", "chosen", "claude-haiku-5-5", 44_900, 0, 45_600, 0.0047],
].map(([step, ranOn, outcome, model, before, cached, full, usd], n) => ({
  sessionId: `s-demo-${n}`,
  turnId: `u${n + 2}`,
  step: step as TierStep,
  ranOn: ranOn as ModelTier,
  outcome: outcome as SwitchedTurn["outcome"],
  model: model as string,
  contextBefore: before as number,
  cacheReadTokens: cached as number,
  fullPriceTokens: full as number,
  inputCostUsd: usd as number,
}));

/** The demo's rows by tier and step and its switched turns; empty outside a factory mode. */
export function demoTierScorecard(
  days: ScorecardDays,
  factory: boolean,
): Required<Pick<FactoryScorecard, "tiers" | "steps" | "switched">> {
  if (!factory) return { tiers: [], steps: [], switched: [] };
  return {
    tiers: TIERS.map(([tier, f]) => row(tier, null, f, days)).filter((r) => r.turns > 0),
    steps: STEPS.map(([step, f]) => row(null, step, f, days)).filter((r) => r.turns > 0),
    switched: SWITCHED.slice(0, days === 7 ? 2 : SWITCHED.length),
  };
}
