import {
  type FactoryItem,
  type FactoryPlan,
  type FactoryPlanSubmission,
  interviewHeld,
  isMechanical,
  type Session,
  specHeld,
  storedPlan,
  validatePlan,
} from "@codefactory/contracts";
import { badRequest } from "../errors";
import type { FactoryContext } from "./context";
import { comment } from "./pipeline";
import { INTERVIEW_WAITS } from "./prompts-clarify";
import { MECHANICAL_NO_PLAN, PLAN_WAITS, partStep, planText } from "./prompts-plan";
import { approvalOnSubmit, raiseSpecInbox, specGateOn } from "./spec-approval";

/**
 * The Plan step (§10.1 Plan): after an analysis that decided `plan` (and its Clarify), the analyst
 * proposes the parts with `factory_submit_plan`. Code refuses a plan with a criterion no part
 * owns, a part that owns none, or too few or too many parts (`validatePlan`). With spec approval
 * on, the spec and its plan then wait for a person together, as a spec does; in a dark factory
 * the plan is approved at once. At most one planned feature is built at a time per project: a
 * second one waits at Plan, holding no agent and no room under the open pull request limit.
 */

/** The project's other planned feature being built (Part 1 sent, not yet merged), or null. */
export function plannedInFlight(ctx: FactoryContext, item: FactoryItem): FactoryItem | null {
  return (
    ctx.store
      .items(item.projectId, ["building", "verifying"])
      .find((i) => i.id !== item.id && i.plan && i.plan.phase !== "proposed") ?? null
  );
}

/** "#140" or the title: how a planned feature in flight is named in a note. */
export function itemName(item: FactoryItem): string {
  return item.issue ? `#${item.issue.number}` : `"${item.title}"`;
}

/** The note on a plan that waits for the one in flight. */
export function waitingTurnNote(other: FactoryItem): string {
  return `Plan ready: waits for ${itemName(other)}, the planned feature in flight (one at a time)`;
}

function builderItem(ctx: FactoryContext, session: Session): FactoryItem {
  const item = session.projectId
    ? ctx.store
        .items(session.projectId, ["building"])
        .find((i) => i.builderSessionId === session.id)
    : undefined;
  if (!item) throw badRequest("You are not building a factory work item", "not_a_builder");
  return item;
}

/** `factory_submit_plan`: record a validated plan, then wait or send Part 1. */
export async function submitPlan(
  ctx: FactoryContext,
  session: Session,
  sub: FactoryPlanSubmission,
): Promise<{ recorded: boolean; next: string }> {
  const item = builderItem(ctx, session);
  if (isMechanical(item)) throw badRequest(MECHANICAL_NO_PLAN, "mechanical_no_plan");
  if (item.type !== "feature" || item.investigation?.outcome !== "plan") {
    throw badRequest(
      "Only a feature whose analysis decided `plan` is planned: submit the analysis with `factory_submit_analysis` first.",
      "not_planned",
    );
  }
  if (interviewHeld(item)) return { recorded: false, next: `Not recorded. ${INTERVIEW_WAITS}` };
  if (item.plan && item.plan.phase !== "proposed") {
    return { recorded: false, next: `Already recorded. Carry on:\n\n${partStep(item)}` };
  }
  if (item.plan && specHeld(item))
    return { recorded: false, next: `Already recorded. ${PLAN_WAITS}` };
  const problems = validatePlan(sub, item.acceptanceCriteria);
  if (problems.length > 0) {
    throw badRequest(
      `Nothing was recorded. Fix the plan and call \`factory_submit_plan\` again:\n${problems.map((p) => `- ${p}`).join("\n")}`,
      "plan_invalid",
    );
  }
  const at = ctx.now().toISOString();
  const project = ctx.projects.get(item.projectId);
  const gated = specGateOn(project, ctx.store.loopOrNew(item.projectId, ctx.now()));
  const plan = storedPlan(sub, item.acceptanceCriteria, at);
  const other = plannedInFlight(ctx, item);
  // Part 1 goes in this answer when nothing waits: no approval, no planned feature in flight.
  const startNow = !gated && !other;
  const updated = ctx.store.updateItem(item.id, (i) => ({
    ...i,
    plan: startNow ? startedPlan(plan, at) : plan,
    specApproval: gated ? approvalOnSubmit(ctx, i, true) : i.specApproval,
    note: gated
      ? `Waiting for you to approve the plan (${plan.parts.length} parts)`
      : other
        ? waitingTurnNote(other)
        : null,
  }));
  const next = gated
    ? "Next: a maintainer approves the spec and its plan in CodeFactory (or asks for changes) before it is built."
    : other
      ? `Next: Part 1, once ${itemName(other)}, the planned feature being built, is merged.`
      : "Next: Part 1.";
  await comment(
    ctx,
    updated,
    `**CodeFactory software factory**: planned in ${plan.parts.length} parts, built one after another on one branch and merged as one pull request.\n\n${planText(plan)}\n\n${next}`,
  );
  if (gated) raiseSpecInbox(ctx, updated);
  if (!startNow) return { recorded: true, next: PLAN_WAITS };
  return { recorded: true, next: partStep(updated) };
}

/** The plan with its first part sent at `at`. */
export function startedPlan(plan: FactoryPlan, at: string): FactoryPlan {
  return {
    ...plan,
    phase: "building",
    current: 0,
    parts: plan.parts.map((p, i) =>
      i === 0 ? { ...p, state: "building", sentAt: at, sends: p.sends + 1 } : p,
    ),
  };
}
