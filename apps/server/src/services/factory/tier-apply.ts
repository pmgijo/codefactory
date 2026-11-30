import {
  type FactoryItem,
  type FactoryLoop,
  nextTierUp,
  type Project,
  type Session,
  STEP_TIER,
  type TierStep,
  type TurnTier,
  tiersInUse,
} from "@codefactory/contracts";
import { errorMessage } from "../errors";
import type { FactoryContext } from "./context";
import { implementStep } from "./prompts";
import { claimSlot } from "./slots";
import { isFactorySession } from "./starter";
import { builderStep, stepModel, tuningTiers } from "./tier-choice";
import { planSwitch, switchRecord } from "./tier-switch";

/**
 * Where a factory builder's model changes in the middle of its work (§15.4 rules 1 and 2):
 * when a feature goes from Analyze to Implement, and once at the round cap. Only the factory's
 * builders: a session a person started keeps its model (rule 3), and nothing here reaches it.
 * With no tier set, or the tiers off, nothing here does anything and no turn is recorded.
 */

/** Nudge marks of the hand-over from Analyze to Implement on a new turn (`progress.ts`). */
export const IMPLEMENT_PENDING = "implement_pending";
export const IMPLEMENT_SENT = "implement_sent";

/** The item a factory session builds right now. */
function itemOf(ctx: FactoryContext, s: Session): FactoryItem | undefined {
  if (!s.projectId || !isFactorySession(s)) return undefined;
  return ctx.store.items(s.projectId, ["building"]).find((i) => i.builderSessionId === s.id);
}

/** The context the session carries now, read before its model changes. */
function contextOf(ctx: FactoryContext, sessionId: string): number | undefined {
  return ctx.repo.find(sessionId)?.usage?.contextTokens;
}

/**
 * What changing a feature's builder from the Analyze tier to the Implement tier would do, or
 * null when no tier is set for it (the builder carries on as it always did).
 */
function implementPlan(ctx: FactoryContext, item: FactoryItem, builder: Session) {
  const settings = tuningTiers(ctx.store.loopOrNew(item.projectId, ctx.now()).tuning);
  const picked = stepModel("implement_feature", settings);
  if (!picked.model) return null;
  const from = STEP_TIER.analyze;
  const plan = planSwitch({
    from,
    to: picked.tier,
    target: picked.model,
    session: builder,
    live: ctx.sessions.canSwitchModel(builder.provider),
    escalating: false,
  });
  return { plan, from, picked };
}

/**
 * Whether a feature's builder, having just reported its analysis, should end its turn so the
 * implementation starts on a turn of its own: a tier is set for the Implement step. The turn
 * records what happened to the model (`chosen` when it switched or already ran the tier's,
 * `kept` when the provider can't switch or the tier is on another provider), so the scorecard
 * knows what the implementation ran on. With no tier set the builder carries on in the same
 * turn, as it always did.
 */
export function implementNeedsNewTurn(ctx: FactoryContext, item: FactoryItem, s: Session): boolean {
  if (!isFactorySession(s) || item.type !== "feature") return false;
  return implementPlan(ctx, item, s) !== null;
}

/**
 * Send the builder its Implement step as a turn of its own, on the Implement tier: the model is
 * changed first where the provider can (the context carried is recorded before), else the turn
 * records that the session's model was kept. With no tier set it is the plain message it was.
 */
export async function startImplementation(
  ctx: FactoryContext,
  item: FactoryItem,
  builder: Session,
  text: string,
): Promise<void> {
  const wanted = implementPlan(ctx, item, builder);
  if (!wanted) return ctx.sessions.startTurn(builder.id, text);
  const { plan, from } = wanted;
  const before = contextOf(ctx, builder.id);
  if (plan.change) await ctx.sessions.setModel(builder.id, plan.model);
  const tier = switchRecord("implement_feature", plan, from, before);
  return ctx.sessions.startTurn(builder.id, text, tier);
}

/**
 * What to record on a planned part's message, with the model changed first where it should
 * (§15.4): a planned part is implementation work, so it runs on the Mid tier; the plan itself
 * (and Accept, through the reviewer) runs on Strong. Part 1 moves the builder from the Strong
 * tier it planned on to Mid, where the provider can switch live and Mid is on its provider; later
 * parts are already there. Null with no Mid tier set, or for a session that isn't a factory
 * builder: the part is sent as it always was.
 */
export async function partTurnTier(
  ctx: FactoryContext,
  item: FactoryItem,
  builder: Session,
): Promise<TurnTier | null> {
  if (!isFactorySession(builder)) return null;
  const settings = tuningTiers(ctx.store.loopOrNew(item.projectId, ctx.now()).tuning);
  const picked = stepModel("implement_feature", settings);
  if (!picked.model) return null;
  // Where the builder is now: already on Mid's model, or still on the tier it planned on. In a
  // dark factory Part 1 is the plan's own answer, in the planning turn, so it is later parts
  // that make the first switch.
  const onMid = picked.model.provider === builder.provider && picked.model.model === builder.model;
  const from = onMid ? picked.tier : STEP_TIER.analyze;
  const plan = planSwitch({
    from,
    to: picked.tier,
    target: picked.model,
    session: builder,
    live: ctx.sessions.canSwitchModel(builder.provider),
    escalating: false,
  });
  const before = contextOf(ctx, builder.id);
  if (plan.change) {
    try {
      await ctx.sessions.setModel(builder.id, plan.model);
    } catch (error) {
      ctx.log?.(`factory: switching ${builder.id} for a part: ${errorMessage(error)}`);
      return null;
    }
  }
  return switchRecord("implement_feature", plan, from, before);
}

/**
 * The one escalation at the round cap (§15.4 rule 1): the builder runs once more on the tier
 * above the one its implementation is on, then the item stops as before. Returns what the extra
 * round's message records, with the model already changed where the provider can; null when
 * nothing escalates: not a factory builder, no tier set, or no tier set above. A provider that
 * can't change model live (or a tier on another provider) still gets its one round, on the model
 * it has, and the turn records `kept`.
 */
export async function escalateAtCap(
  ctx: FactoryContext,
  session: Session,
): Promise<TurnTier | null> {
  const item = itemOf(ctx, session);
  if (!item) return null;
  const tuning = ctx.store.loopOrNew(item.projectId, ctx.now()).tuning;
  const settings = tuningTiers(tuning);
  if (!tiersInUse(settings.tiers, settings.enabled)) return null;
  // The tier its implementation is on: a feature mid, a docs change or a bug small.
  const step: TierStep = builderStep({ type: item.type, investigation: item.investigation });
  const from = STEP_TIER[step === "analyze" ? "implement_feature" : step];
  // One tier up, skipping a tier that is not set: the next set tier above.
  let to = nextTierUp(from);
  while (to && !settings.tiers?.[to]) to = nextTierUp(to);
  const target = to ? settings.tiers?.[to] : null;
  if (!to || !target) {
    // Tiers are in use but none is set above: no escalation, and the stop says so.
    ctx.repo.update(session.id, (s) =>
      s.checks ? { ...s, checks: { ...s.checks, escalationSkipped: true } } : s,
    );
    return null;
  }
  const plan = planSwitch({
    from,
    to,
    target,
    session,
    live: ctx.sessions.canSwitchModel(session.provider),
    escalating: true,
  });
  const before = contextOf(ctx, session.id);
  if (plan.change) {
    try {
      await ctx.sessions.setModel(session.id, plan.model);
    } catch (error) {
      ctx.log?.(`factory: escalating ${session.id}: ${errorMessage(error)}`);
      return null;
    }
  }
  // Still one more round when the model can't change (`kept`): the design's one escalation.
  return switchRecord("gate_fix", plan, from, before);
}

/**
 * The hand-over from Analyze to Implement for a feature whose builder ended its turn after its
 * analysis (`implementNeedsNewTurn`): once the builder is idle and a slot is free, the
 * implementation is sent as a turn of its own on the Implement tier. Null when there is nothing
 * to hand over (the usual case): building goes on as before.
 */
export async function advanceImplement(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  builder: Session,
): Promise<FactoryLoop | null> {
  if (!item.nudges[IMPLEMENT_PENDING] || item.nudges[IMPLEMENT_SENT]) return null;
  if (builder.status !== "idle") return null;
  if (loop.state === "paused") return loop;
  if (!claimSlot(ctx, project, "resume", `implement:${item.id}`, { wake: builder.id })) {
    return loop;
  }
  try {
    await startImplementation(ctx, item, builder, implementStep(item));
  } catch (error) {
    ctx.log?.(`factory: implementation of ${item.id} not sent: ${errorMessage(error)}`);
    return loop;
  }
  const at = ctx.now().toISOString();
  ctx.store.updateItem(item.id, (i) => ({
    ...i,
    nudges: { ...i.nudges, [IMPLEMENT_SENT]: at },
  }));
  return loop;
}

/** Mark that the builder was told to end its turn so the implementation starts on its own. */
export function markImplementPending(ctx: FactoryContext, item: FactoryItem): void {
  const at = ctx.now().toISOString();
  ctx.store.updateItem(item.id, (i) => ({
    ...i,
    nudges: { ...i.nudges, [IMPLEMENT_PENDING]: at },
  }));
}

/** What the builder is told when its implementation will start on a turn of its own. */
export const IMPLEMENT_NEXT =
  "Recorded. Your implementation starts on its own turn: end your turn now, and don't change any files or open a pull request. CodeFactory sends you the Implement step next.";
