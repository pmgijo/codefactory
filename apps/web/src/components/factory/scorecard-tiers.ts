import {
  type ModelTier,
  nextTierUp,
  STEP_TIER,
  type SwitchedTurn,
  TIER_STEP_LABEL,
  type TierScorecardRow,
  type TierStep,
} from "@codefactory/contracts";
import { money, percent, tokens } from "@/components/usage/format";

/**
 * The scorecard per tier and per step as the panel shows them (§15.4, "Measuring"): which tier
 * or step a row is, what its turns cost, how often a step needed the escalation, and what a
 * switched turn read at full price, so the switch threshold can be set from real numbers.
 */

/** What a project sees with no tier recorded on any turn. */
export const NO_TIERS = "No tiers set: every turn ran on the role's model.";

const TIER_LABEL: Record<ModelTier, string> = { strong: "Strong", mid: "Mid", small: "Small" };

/** "Strong", "Mid", "Small", or "Role's model" for the turns that ran on no tier. */
export function tierLabel(tier: ModelTier | null): string {
  return tier ? TIER_LABEL[tier] : "Role's model";
}

/** "Fix failing gates" and the like. */
export function stepLabel(step: TierStep | null): string {
  return step ? TIER_STEP_LABEL[step] : "No step";
}

/** Whether any turn ran on a tier: otherwise the card says that none is set. */
export function anyTierUsed(rows: TierScorecardRow[] | undefined): boolean {
  return (rows ?? []).some((r) => r.tier !== null);
}

/** What the row's turns cost: "≈ $4.10" estimated, "$4.10" reported, "Not priced". */
export function turnsCost(row: TierScorecardRow): string {
  if (row.costUsd === 0 && row.unpricedTurns > 0) return "Not priced";
  return money(row.costUsd, row.estimatedUsd > 0);
}

/** Cost per merge of the row's finished work: "≈ $2.40", or "—" without a merge. */
export function tierCostPerMerge(row: TierScorecardRow): string {
  if (row.costPerMergeUsd === null) return "—";
  return money(row.costPerMergeUsd, row.estimatedUsd > 0);
}

/** Turns that ran on a tier (not unset, not kept): what an escalation is counted against. */
function onATier(row: TierScorecardRow): number {
  return Math.max(0, row.turns - row.unset - row.kept);
}

/**
 * "1 of 6 · 17%": escalated turns of the turns that ran on a tier; "—" with none on a tier, or
 * for a step on the top tier, which has nothing to escalate to.
 */
export function escalations(row: TierScorecardRow): string {
  const total = onATier(row);
  if (total === 0 || (row.step && nextTierUp(STEP_TIER[row.step]) === null)) return "—";
  return `${row.escalated} of ${total} · ${percent(row.escalated / total)}`;
}

/** "4 on a tier · 1 kept · 2 unset": how the row's turns chose their model. */
export function turnsTitle(row: TierScorecardRow): string {
  return [
    `${onATier(row)} on a tier`,
    row.escalated > 0 ? `${row.escalated} escalated` : null,
    row.kept > 0 ? `${row.kept} kept the session's model` : null,
    row.unset > 0 ? `${row.unset} with no tier set` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Median time to merge, from a server that reports it; "—" otherwise. */
export function tierMedianMs(row: TierScorecardRow): number | null {
  return row.medianMergeMs ?? null;
}

/** A switched turn's input: "41.5k before · 500 cached · 42k full price". */
export function switchedInput(turn: SwitchedTurn): string {
  return `${tokens(turn.contextBefore)} before · ${tokens(turn.cacheReadTokens)} cached · ${tokens(turn.fullPriceTokens)} full price`;
}

/** A switched turn's input cost: "$0.0043" at list price, or "Not priced". */
export function switchedCost(turn: SwitchedTurn): string {
  return turn.inputCostUsd === null ? "Not priced" : money(turn.inputCostUsd, true);
}

/** Over all the switched turns: the share of their input read at full price ("96%"). */
export function fullPriceShare(turns: SwitchedTurn[]): string {
  const full = turns.reduce((n, t) => n + t.fullPriceTokens, 0);
  const all = full + turns.reduce((n, t) => n + t.cacheReadTokens, 0);
  return percent(all > 0 ? full / all : null);
}
