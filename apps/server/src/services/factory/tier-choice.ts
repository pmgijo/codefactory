import {
  type FactoryItem,
  type FactoryTuning,
  type ModelTier,
  type ModelTiers,
  type Project,
  STEP_TIER,
  type TierModel,
  type TierStep,
  type TurnTier,
  tiersInUse,
} from "@codefactory/contracts";
import type { AgentWanted } from "./agent-choice";

/**
 * A model per step (§15.4): which provider and model a step starts on, given the tiers a
 * project or the factory has set. Nothing here branches on a provider or a model id. A step
 * whose tier is unset, or whose tiers are switched off, gets the role's choice of today, so a
 * project that sets nothing behaves as it did.
 */

/** The tiers of one place (the factory's tuning, or a project's) and whether they are on. */
export interface TierSettings {
  tiers: ModelTiers | null;
  enabled: boolean;
}

/** The factory's tiers (`FactoryTuning.tiers`). */
export function tuningTiers(tuning: Pick<FactoryTuning, "tiers" | "tiersEnabled">): TierSettings {
  return { tiers: tuning.tiers, enabled: tuning.tiersEnabled };
}

/** A project's tiers for Assisted and Manual (`Project.tiers`); none when it set nothing. */
export function projectTiers(project: Pick<Project, "tiers">): TierSettings {
  return { tiers: project.tiers?.tiers ?? null, enabled: project.tiers?.enabled ?? true };
}

/** What the settings say for one step: its tier, and the model set for it, if any. */
export interface StepModel {
  step: TierStep;
  tier: ModelTier;
  /** Null: the tier is unset, or the tiers are off, so the role's choice stands. */
  model: TierModel | null;
}

/** The tier of `step` and the model set for it. */
export function stepModel(step: TierStep, settings: TierSettings): StepModel {
  const tier = STEP_TIER[step];
  const set = tiersInUse(settings.tiers, settings.enabled)
    ? (settings.tiers?.[tier] ?? null)
    : null;
  return { step, tier, model: set };
}

/**
 * Where `step` is wanted: the tier's provider and model when one is set, else `role`, the
 * choice the settings made before tiers existed.
 */
export function wantedForStep(
  step: TierStep,
  role: AgentWanted,
  settings: TierSettings,
): { wanted: AgentWanted; picked: StepModel } {
  const picked = stepModel(step, settings);
  const wanted = picked.model
    ? { provider: picked.model.provider, model: picked.model.model }
    : role;
  return { wanted, picked };
}

/**
 * What to record on the turn's message (`UserInput.tier`): the step and its tier, and the
 * model it was started on. `chosen` only when the tier set the provider and model and the turn
 * got exactly them; `unset` when the role's choice stood, and also when the tier's provider
 * wasn't available and another one took the turn (the availability fallback of
 * `chooseAgent`), because then the tier did not decide where it ran.
 */
export function startedOn(
  picked: StepModel,
  wanted: AgentWanted,
  got: { provider: string; model: string | null },
): TurnTier {
  const honoured =
    picked.model !== null && got.provider === wanted.provider && got.model === wanted.model;
  return {
    step: picked.step,
    tier: picked.tier,
    ranOn: picked.tier,
    outcome: honoured ? "chosen" : "unset",
    model: got.model,
  };
}

/**
 * The step a factory builder is started for (§15.4): a feature starts on its analysis and, once
 * it has one, on its implementation; a bug or docs change on a small implementation. Small is
 * judged by the item's type, never by a model's say-so (rule 4); an item from before types
 * existed is built like a feature.
 */
export function builderStep(item: Pick<FactoryItem, "type" | "investigation">): TierStep {
  if (item.type === "bug" || item.type === "docs") return "implement_small";
  return item.type === "feature" && !item.investigation ? "analyze" : "implement_feature";
}
