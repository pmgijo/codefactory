import { z } from "zod";
import { ProviderId } from "./common";

/**
 * A model per step (§15.4): three tiers, each a provider and a model. A step CodeFactory starts
 * a turn for runs on the tier it belongs to. Every tier is unset by default, and an unset tier
 * means the step runs where it ran before tiers existed, so a project that sets nothing
 * behaves exactly as it did.
 */

/** How strong a model a step needs: judgement and trust (`strong`), most output (`mid`), a narrow fix (`small`). */
export const ModelTier = z.enum(["strong", "mid", "small"]);
export type ModelTier = z.infer<typeof ModelTier>;

/** The tiers from cheapest to dearest: an escalation moves up this list. */
export const MODEL_TIER_ORDER: readonly ModelTier[] = ["small", "mid", "strong"];

/** One tier's provider and model. A null model is the provider's own default. */
export const TierModel = z.object({
  provider: ProviderId,
  model: z.string().min(1).nullable().default(null),
});
export type TierModel = z.infer<typeof TierModel>;

/**
 * A project's tiers: each one a model, or null while unset. Absent keys read as unset. For a
 * factory project they sit in the factory tuning (`FactoryTuning.tiers`); for Assisted and
 * Manual in the project (`Project.tiers`), where the session's model is the person's choice and
 * a tier reaches only the turns CodeFactory starts (§15.4).
 */
export const ModelTiers = z.object({
  strong: TierModel.nullable().default(null),
  mid: TierModel.nullable().default(null),
  small: TierModel.nullable().default(null),
});
export type ModelTiers = z.infer<typeof ModelTiers>;

/** A project's tiers in Assisted and Manual: the tiers, and a switch to leave them all unused. */
export const ProjectTiers = z.object({
  /** The tiers. */
  tiers: ModelTiers.prefault({}),
  /** Off: no tier is used, whatever is set. On by default, and a tier is unset by default. */
  enabled: z.boolean().default(true),
});
export type ProjectTiers = z.infer<typeof ProjectTiers>;

/**
 * A change to a project's tiers: the tiers it names change (a model sets one, null unsets it),
 * the others stay as they are, and `enabled` is the switch. Unlike `ProjectTiers.partial()`,
 * absent keys stay absent, so saving one tier never resets the rest.
 */
export const ProjectTiersPatch = z.object({
  tiers: z
    .object({
      strong: TierModel.nullable().optional(),
      mid: TierModel.nullable().optional(),
      small: TierModel.nullable().optional(),
    })
    .optional(),
  enabled: z.boolean().optional(),
});
export type ProjectTiersPatch = z.infer<typeof ProjectTiersPatch>;

/**
 * A project's tiers after a patch: the tiers the patch names change (null unsets one), the
 * rest and the switch stay as they were, and an absent `current` starts from nothing set.
 */
export function applyProjectTiersPatch(
  current: ProjectTiers | undefined,
  patch: ProjectTiersPatch,
): ProjectTiers {
  const base = current ?? ProjectTiers.parse({});
  const tiers: ModelTiers = { ...base.tiers };
  for (const tier of MODEL_TIER_ORDER) {
    const change = patch.tiers?.[tier];
    if (change !== undefined) tiers[tier] = change;
  }
  return { tiers, enabled: patch.enabled ?? base.enabled };
}

/** Whether any tier is set (and, for a project, on): the only case a step can change model. */
export function tiersInUse(tiers: Partial<ModelTiers> | null | undefined, enabled = true): boolean {
  if (!enabled || !tiers) return false;
  return MODEL_TIER_ORDER.some((t) => Boolean(tiers[t]));
}

/** The next tier up from `tier`, or null at the top (nothing to escalate to). */
export function nextTierUp(tier: ModelTier): ModelTier | null {
  return MODEL_TIER_ORDER[MODEL_TIER_ORDER.indexOf(tier) + 1] ?? null;
}

/**
 * The steps CodeFactory starts a turn for with a tier (§15.4): the feature analyst, a feature's
 * implementation, a docs or one-part bug's implementation, a gate-fix round, and the review.
 * Clarify, Plan and Accept come with their phases.
 */
export const TierStep = z.enum([
  "analyze",
  "implement_feature",
  "implement_small",
  "gate_fix",
  "review",
]);
export type TierStep = z.infer<typeof TierStep>;

/** The tier each step belongs to. Escalation moves a turn up from this one. */
export const STEP_TIER: Readonly<Record<TierStep, ModelTier>> = {
  analyze: "strong",
  implement_feature: "mid",
  implement_small: "small",
  gate_fix: "small",
  review: "strong",
};

/** What a step is called for people. */
export const TIER_STEP_LABEL: Readonly<Record<TierStep, string>> = {
  analyze: "Analyze",
  implement_feature: "Implement a feature",
  implement_small: "Implement a small change",
  gate_fix: "Fix failing gates",
  review: "Review",
};

/**
 * Why a turn ran on the model it did, when a tier was in play:
 * - `chosen`: the step's tier was set, and the turn ran on it;
 * - `escalated`: the gates still failed at the round cap, so it ran once on the next tier up;
 * - `kept`: the step's tier was set but the session's model stayed, because its provider can't
 *   change model in a running session (`ProviderCapabilities.liveModel`);
 * - `unset`: no tier was set for the step, so it ran where it would have without tiers.
 */
export const TierOutcome = z.enum(["chosen", "escalated", "kept", "unset"]);
export type TierOutcome = z.infer<typeof TierOutcome>;

/**
 * What was decided for one turn CodeFactory started: recorded on the turn, never inferred, so
 * the scorecard can read it and the later threshold for switching can be set from real numbers.
 */
export const TurnTier = z.object({
  step: TierStep,
  /** The tier the step belongs to. */
  tier: ModelTier,
  /** The tier the turn actually ran on (the next one up after an escalation). */
  ranOn: ModelTier,
  outcome: TierOutcome,
  /** The model the turn ran on (null: the provider's default). */
  model: z.string().min(1).nullable().default(null),
  /**
   * The context it carried when the model was switched, in tokens, read before the switch. Set
   * only on a turn whose model changed: what a switch has to re-read at the new model's price.
   */
  contextBefore: z.int().nonnegative().optional(),
});
export type TurnTier = z.infer<typeof TurnTier>;

/**
 * A turn whose model was switched, with what it cost to read its input: the context it carried
 * before the switch (`TurnTier.contextBefore`, recorded on the message that started the turn)
 * joined with the turn's own usage from the ledger, which keeps cache reads, full-price input
 * and cost per turn. The threshold for switching is set from these numbers, so a turn that was
 * switched is read back whole: the cost of losing the prompt cache is `fullPriceTokens` at the
 * new model's price against `cacheReadTokens` at the cache price. Joined when asked for, never
 * stored twice.
 */
export const SwitchedTurn = z.object({
  sessionId: z.string().min(1),
  turnId: z.string().min(1),
  step: TierStep,
  ranOn: ModelTier,
  outcome: TierOutcome,
  model: z.string().min(1).nullable(),
  /** The context carried before the switch, in tokens. */
  contextBefore: z.int().nonnegative(),
  /** Input tokens read from the provider's prompt cache. */
  cacheReadTokens: z.int().nonnegative(),
  /** Input tokens charged at the full input price: uncached input and cache writes. */
  fullPriceTokens: z.int().nonnegative(),
  /** The turn's input cost in USD, reported or priced from the table; null when neither. */
  inputCostUsd: z.number().nonnegative().nullable(),
});
export type SwitchedTurn = z.infer<typeof SwitchedTurn>;
