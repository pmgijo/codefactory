import {
  currentPart,
  type FactoryItem,
  type FactoryLoop,
  type FactoryPlan,
  type FactoryPlanSubmission,
  mayRevise,
  PLAN_REVISIONS_MAX,
  type PlanPart,
  type PlanRevisionBy,
  type Project,
  type Session,
  validatePlanRevision,
} from "@codefactory/contracts";
import { badRequest, conflict, errorMessage, notFound } from "../errors";
import { type FactoryContext, raiseInbox } from "./context";
import { stoppedSinceNudge } from "./idle";
import { startIntegrator } from "./integrator";
import { stopBeforeAgentTurn } from "./item-budget";
import { markStuck } from "./outcomes";
import { boundaryNudges, withPart } from "./parts";
import { comment } from "./pipeline";
import { PLAN_WAITS, partStep, planRevisionStep, planText } from "./prompts-plan";
import { repairSlot, usablePrAgent } from "./rebase";
import { wakeForRound } from "./scout-compact";
import { approvalOnSubmit, raiseSpecInbox, specGateOn } from "./spec-approval";

/**
 * A plan revised while it is built (§10.1 Plan revisions). A builder that can't build its part as
 * planned finishes `blocked`: the part isn't sent again, and the feature waits as "Plan needs
 * revising", holding no agent and no room, until a person or the Assistant asks for a revision (a
 * dark factory asks once per feature by itself, flagged). The analyst then replaces only the parts
 * not yet approved (`validatePlanRevision`); the revised plan waits for approval like the first.
 * Whatever the blocked part pushed stays on the branch and is reviewed with the first new part. At
 * most two revisions: a further request stops the feature for a person.
 */

const INBOX = "inbox:factory-plan-revision:";

/** The inbox item asking for a revision of an item's plan. */
export const planRevisionInboxId = (itemId: string) => `${INBOX}${itemId}`;

const NUDGE = "builder_revise";

function note(ctx: FactoryContext, item: FactoryItem, text: string): void {
  if (item.note !== text)
    ctx.store.updateItem(item.id, (i) => ({ ...i, note: text }), { touch: false });
}

function withPlan(item: FactoryItem, patch: Partial<FactoryPlan>): FactoryItem {
  return { ...item, plan: { ...(item.plan as FactoryPlan), ...patch } };
}

/**
 * Whether the part's agent finished its turn on the part `blocked`: the part can't be built as
 * planned. Recorded on the plan, with the agent's reason.
 */
export function recordBlocked(
  ctx: FactoryContext,
  item: FactoryItem,
  part: PlanPart,
  agent: Session,
): boolean {
  const result = agent.result;
  if (result?.outcome !== "blocked" || !part.sentAt) return false;
  if (Date.parse(result.at) <= Date.parse(part.sentAt)) return false;
  const at = ctx.now().toISOString();
  ctx.store.updateItem(item.id, (i) =>
    withPlan(i, { blocked: { part: part.id, reason: result.summary.slice(0, 4_000), at } }),
  );
  return true;
}

/**
 * The revision's part of the building step: wait for someone to ask (or ask, once, in a dark
 * factory), stop for a person past the limit, send the analyst its step, and remind it once.
 */
export async function advanceRevision(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  builder: Session | undefined,
): Promise<FactoryLoop> {
  const plan = item.plan as FactoryPlan;
  if (!mayRevise(plan)) {
    closeRevisionInbox(ctx, item.id, "Stopped for a person");
    const why = plan.blocked
      ? `${plan.blocked.part} can't be built as planned: ${plan.blocked.reason}`
      : "Another revision of the plan was asked for";
    return markStuck(
      ctx,
      loop,
      item,
      `${why}. The plan was revised ${PLAN_REVISIONS_MAX} times already`,
      "Read the plan and the pull request, then decide: build the rest by hand on its branch, close it, or retry it.",
    );
  }
  const revising = plan.revising;
  if (!revising) {
    const blocked = plan.blocked;
    if (!blocked) return loop;
    // A dark factory asks once per feature by itself; a second blocked part waits for a person.
    const asked = plan.revisions.some((r) => r.by === "auto");
    if (project.autonomyMode === "dark_factory" && !asked) {
      const at = ctx.now().toISOString();
      ctx.store.updateItem(item.id, (i) =>
        withPlan(i, {
          revising: { by: "auto", note: blocked.reason, requestedAt: at, sentAt: null },
        }),
      );
      raiseInbox(ctx, {
        id: planRevisionInboxId(item.id),
        kind: "message",
        notify: "needs_you",
        priority: "high",
        projectId: item.projectId,
        issue: item.issue,
        pr: item.pr,
        title: `Factory revised a plan: ${item.title}`,
        body: `${blocked.part} couldn't be built as planned: ${blocked.reason}\n\nThe dark factory asked the agent for a revised plan of the parts not yet built (once per feature).`,
      });
      return loop;
    }
    raiseInbox(ctx, {
      id: planRevisionInboxId(item.id),
      kind: "plan_revision",
      notify: "needs_you",
      projectId: item.projectId,
      issue: item.issue,
      pr: item.pr,
      title: `Revise the plan: ${item.title}`,
      body: `${blocked.part} can't be built as planned: ${blocked.reason}\n\nAsk for a revised plan of the parts not yet built on the item page.`,
    });
    note(ctx, item, `Plan needs revising: ${blocked.part} can't be built as planned`);
    return loop;
  }
  if (revising.sentAt) return awaitRevision(ctx, loop, item, builder, revising.sentAt);
  // Paused (the daily budget, failures in a row): no agent turn starts.
  if (loop.state === "paused") {
    note(ctx, item, "Plan revision asked for: it starts once the loop resumes");
    return loop;
  }
  // A revision is an agent turn: an item over its spend cap stops before it.
  const stopped = await stopBeforeAgentTurn(ctx, project, loop, item);
  if (stopped) return stopped;
  const usable = usablePrAgent(ctx, item);
  if ("awaiting" in usable) return loop;
  const agent = usable.agent;
  const sent = () => {
    const at = ctx.now().toISOString();
    ctx.store.updateItem(item.id, (i) =>
      withPlan(
        { ...i, note: "The analyst revises the plan" },
        {
          revising: { ...revising, sentAt: at },
        },
      ),
    );
  };
  if (!agent || agent.status === "failed" || agent.status === "stopped") {
    if (!item.pr) return loop;
    try {
      const pr = await ctx.github.prDetails(project.id, item.pr.number);
      if (await startIntegrator(ctx, project, loop, item, pr, "part", [])) sent();
    } catch (error) {
      note(ctx, item, `Could not read the PR: ${errorMessage(error)}`);
    }
    return loop;
  }
  if (!repairSlot(ctx, project, item, agent)) {
    note(ctx, item, "Plan revision asked for: waiting for a free agent");
    return loop;
  }
  await wakeForRound(ctx, agent, planRevisionStep(item), "builder");
  sent();
  return loop;
}

/** The analyst was sent the revision: wait for its turn, remind it once, then stop for a person. */
async function awaitRevision(
  ctx: FactoryContext,
  loop: FactoryLoop,
  item: FactoryItem,
  builder: Session | undefined,
  sentAt: string,
): Promise<FactoryLoop> {
  if (builder?.status !== "idle" || Date.parse(builder.updatedAt) <= Date.parse(sentAt))
    return loop;
  const asked = item.nudges[NUDGE];
  if (!asked) {
    const at = ctx.now().toISOString();
    ctx.store.updateItem(item.id, (i) => ({ ...i, nudges: { ...i.nudges, [NUDGE]: at } }));
    await ctx.sessions.message(
      builder.id,
      "You ended your turn without the revised plan. Call `factory_submit_plan` now with the parts from the current one on, or `finish` with outcome `blocked` and why.",
    );
    return loop;
  }
  if (!stoppedSinceNudge(builder, asked, ctx.now(), loop.tuning)) return loop;
  return markStuck(
    ctx,
    loop,
    item,
    "The analyst ended without the revised plan",
    "Read its session, then retry the item or build the rest by hand.",
  );
}

/**
 * A person's (or the Assistant's) request for a revised plan, with what should change: allowed
 * while the parts are built, one at a time. The loop sends it to the analyst; past the limit, it
 * stops the feature for a person instead.
 */
export function requestPlanRevision(
  ctx: FactoryContext,
  projectId: string,
  itemId: string,
  noteText: string,
  by: Exclude<PlanRevisionBy, "auto">,
): FactoryItem {
  const item = ctx.store.item(itemId);
  if (!item || item.projectId !== projectId) {
    throw notFound(`No factory item ${itemId}`, "item_not_found");
  }
  const plan = item.plan;
  const building = item.stage === "building" || item.stage === "verifying";
  if (plan?.phase !== "building" || !building) {
    throw conflict(`Item ${itemId} has no plan being built`, "no_plan_building");
  }
  if (plan.revising) throw conflict("A revision is already asked for", "revision_asked");
  const at = ctx.now().toISOString();
  const updated = ctx.store.updateItem(item.id, (i) => ({
    ...withPlan(i, { revising: { by, note: noteText, requestedAt: at, sentAt: null } }),
    // A part in review stops there: the revision decides what is built next.
    stage: "building",
    review: null,
    attempts: 0,
    nudges: boundaryNudges(i.nudges, at),
    note: "Plan revision asked for",
  }));
  closeRevisionInbox(ctx, item.id, "A revision was asked for");
  return updated;
}

/**
 * `factory_submit_plan` while a revision is asked for: the new parts replace the ones not
 * approved, then wait for approval as the first plan did, or the next part starts at once.
 */
export async function submitRevision(
  ctx: FactoryContext,
  item: FactoryItem,
  sub: FactoryPlanSubmission,
): Promise<{ recorded: boolean; next: string }> {
  const plan = item.plan as FactoryPlan;
  const revising = plan.revising;
  if (!revising?.sentAt) throw badRequest("No revision was asked for", "no_revision");
  const problems = validatePlanRevision(plan, sub, item.acceptanceCriteria);
  if (problems.length > 0) {
    throw badRequest(
      `Nothing was recorded. Fix the revision and call \`factory_submit_plan\` again:\n${problems.map((p) => `- ${p}`).join("\n")}`,
      "plan_invalid",
    );
  }
  const at = ctx.now().toISOString();
  const kept = plan.parts.filter((p) => p.state === "approved");
  const replaced = plan.parts.filter((p) => p.state !== "approved");
  const first = currentPart(plan)?.id ?? replaced[0]?.id ?? "";
  const top = Math.max(0, ...plan.parts.map((p) => Number(p.id.slice(1)) || 0));
  const base = kept.at(-1)?.approvedHead ?? null;
  const fresh: PlanPart[] = sub.parts.map((p, i) => ({
    ...p,
    id: `P${top + i + 1}`,
    kind: "planned",
    state: "next",
    // The first new part's review covers whatever the blocked part pushed, too.
    baseHead: i === 0 ? base : null,
    baseDiff: null,
    sentAt: null,
    sends: 0,
    rounds: 0,
    approvedHead: null,
    approvedAt: null,
  }));
  const project = ctx.projects.get(item.projectId);
  const gated = specGateOn(project, ctx.store.loopOrNew(item.projectId, ctx.now()));
  let revised: FactoryPlan = {
    ...plan,
    phase: "proposed",
    parts: [...kept, ...fresh],
    current: kept.length,
    blocked: null,
    revising: null,
    revisions: [
      ...plan.revisions,
      {
        at,
        by: revising.by,
        reason: (plan.blocked?.reason ?? revising.note).slice(0, 4_000),
        fromPart: first,
        replaced: replaced.map((p) => p.title),
      },
    ],
  };
  if (!gated) {
    revised = withPart({ ...revised, phase: "building" }, kept.length, {
      state: "building",
      sentAt: at,
      sends: 1,
    });
  }
  const updated = ctx.store.updateItem(item.id, (i) => ({
    ...i,
    plan: revised,
    specApproval: gated ? approvalOnSubmit(ctx, i, true) : i.specApproval,
    note: gated
      ? `Waiting for you to approve the revised plan (${revised.parts.length} parts)`
      : null,
    nudges: boundaryNudges(
      Object.fromEntries(Object.entries(i.nudges).filter(([k]) => k !== NUDGE)),
      at,
    ),
  }));
  await comment(
    ctx,
    updated,
    `**CodeFactory software factory**: the plan was revised from ${first} on (${revising.by === "user" ? "asked by a person" : revising.by === "assistant" ? "asked by the Assistant" : "its part couldn't be built as planned"}).\n\n${planText(revised)}\n\n${gated ? "Next: a maintainer approves the revised plan." : `Next: ${fresh[0]?.id}.`}`,
  );
  if (gated) {
    raiseSpecInbox(ctx, updated);
    return { recorded: true, next: PLAN_WAITS };
  }
  return { recorded: true, next: partStep(updated) };
}

function closeRevisionInbox(ctx: FactoryContext, itemId: string, text: string): void {
  const open = ctx.inbox.find(planRevisionInboxId(itemId));
  if (open?.status === "open") ctx.inbox.close(open, "resolved", { note: text });
}

/** Resolve revision inbox items whose item no longer waits for one. Each tick. */
export function settleRevisionInbox(ctx: FactoryContext, projectId: string): void {
  for (const open of ctx.inbox.list({ projectId })) {
    if (!open.id.startsWith(INBOX) || open.kind !== "plan_revision") continue;
    const item = ctx.store.item(open.id.slice(INBOX.length));
    if (item?.stage === "building" && item.plan?.blocked && !item.plan.revising) continue;
    ctx.inbox.close(open, "resolved", { note: "Nothing waits for a revision any more" });
  }
}
