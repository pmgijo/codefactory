import type { ModelTier, Session, TierModel, TierStep, TurnTier } from "@codefactory/contracts";

/**
 * Changing a running session's model for a step (§15.4 rule 2): pure. A session keeps its
 * conversation across a switch only where its provider can change model live
 * (`ProviderCapabilities.liveModel`) and the model stays on the same provider; otherwise the step
 * stays on the session's model and the turn records `kept`. There is no threshold: a switch is
 * made whenever a tier is set and these two hold.
 */

/** What a step's turn will do about the model, before it is started. */
export interface SwitchPlan {
  /** `chosen`: on the step's tier; `escalated`: one tier up at the cap; `kept`: the model stays. */
  outcome: "chosen" | "escalated" | "kept";
  /** True when the session's model has to be changed before the turn. */
  change: boolean;
  /** The model the turn runs on: the tier's when it changes or already is, else the session's. */
  model: string | null;
  /** The tier the turn ran on: the target's, or the tier the step was on when `kept`. */
  ranOn: ModelTier;
}

export interface SwitchInput {
  /** The tier the work was on, and the tier it moves to. */
  from: ModelTier;
  to: ModelTier;
  /** What is set for `to`. */
  target: TierModel;
  /** The session as it is now. */
  session: Pick<Session, "provider" | "model">;
  /** Whether the session's provider can change model in a running session. */
  live: boolean;
  /** True at the round cap: the turn is the one escalation. */
  escalating: boolean;
}

/** What to do about the model for one turn. Never null: the caller decides whether a tier is set. */
export function planSwitch(input: SwitchInput): SwitchPlan {
  const { target, session, live, escalating } = input;
  const sameProvider = target.provider === session.provider;
  const sameModel = sameProvider && target.model === session.model;
  const stay: SwitchPlan = {
    outcome: "kept",
    change: false,
    model: session.model,
    ranOn: input.from,
  };
  if (!sameProvider) return stay;
  if (sameModel) {
    // Already on it: a step moved to its tier needs no change; an escalation to the same model
    // is not one, so it is recorded as kept.
    return escalating
      ? stay
      : { outcome: "chosen", change: false, model: session.model, ranOn: input.to };
  }
  if (!live) return stay;
  return {
    outcome: escalating ? "escalated" : "chosen",
    change: true,
    model: target.model,
    ranOn: input.to,
  };
}

/**
 * What goes on the turn's message (`UserInput.tier`). `contextBefore` is the context the session
 * carried when its model changed, read before the change; it is left out when the model stayed,
 * and when the provider reported no context size.
 */
export function switchRecord(
  step: TierStep,
  plan: SwitchPlan,
  from: ModelTier,
  contextBefore: number | undefined,
): TurnTier {
  return {
    step,
    tier: from,
    ranOn: plan.ranOn,
    outcome: plan.outcome,
    model: plan.model,
    ...(plan.change && contextBefore !== undefined ? { contextBefore } : {}),
  };
}
