import {
  currentPart,
  type FactoryItem,
  type FactoryLoop,
  type FactoryPlan,
  type PlanPart,
  type Project,
  type Session,
  specHeld,
} from "@codefactory/contracts";
import { errorMessage } from "../errors";
import type { FactoryContext } from "./context";
import type { FactoryPr } from "./github-port";
import { stoppedSinceNudge } from "./idle";
import { startIntegrator } from "./integrator";
import { failItem } from "./outcomes";
import { plannedInFlight, startedPlan, waitingTurnNote } from "./plan";
import { advanceRevision, recordBlocked } from "./plan-revision";
import { partStep } from "./prompts-plan";
import { repairSlot, usablePrAgent } from "./rebase";
import { wakeForRound } from "./scout-compact";
import { isBusy } from "./sessions";
import { claimSlot } from "./slots";
import { partTurnTier } from "./tier-apply";
import { buildsAhead, finishesOpenWork, wipOf, wipText } from "./wip";

/**
 * Building a planned feature in parts (§10.1 Parts): one builder session builds every part on one
 * branch, compacted between parts. The loop sends it one part at a time, behind a free agent; the
 * part's gates and review run on the head it pushes (`verify.ts`, `part-checks.ts`); approved, the
 * branch is brought up to date with the default branch and the next part is sent. Progress is on
 * the item, so a lost builder is replaced by an integrator that is sent the current part. A drain
 * stops at a part boundary. Accept follows the last part (`accept.ts`).
 */

/** Times one part is sent before the item fails: a builder that keeps ending without pushing. */
export const MAX_PART_SENDS = 3;

const PLAN_NUDGE =
  "You ended your turn without your plan. Call `factory_submit_plan` now with the parts, or `finish` with outcome `blocked` and the reason.";

function note(ctx: FactoryContext, item: FactoryItem, text: string): void {
  if (item.note !== text)
    ctx.store.updateItem(item.id, (i) => ({ ...i, note: text }), { touch: false });
}

/** The item's plan with part `index` changed by `patch`. */
export function withPart(plan: FactoryPlan, index: number, patch: Partial<PlanPart>): FactoryPlan {
  return { ...plan, parts: plan.parts.map((p, i) => (i === index ? { ...p, ...patch } : p)) };
}

/**
 * The plan's part of the building step (`advanceBuilding`): the loop when it owns this tick (the
 * plan is due, waits to start, or a part waits to reach the builder or for its turn to end), or
 * null when building goes on as usual. A spec that waits for its approval is `advanceSpec`'s.
 */
export async function advancePlan(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  builder: Session | undefined,
): Promise<FactoryLoop | null> {
  const plan = item.plan;
  if (!plan) {
    if (item.investigation?.outcome !== "plan" || specHeld(item)) return null;
    return awaitPlan(ctx, loop, item, builder);
  }
  // A part that can't be built as planned, or a revision asked for (`plan-revision.ts`).
  if (plan.blocked || plan.revising) return advanceRevision(ctx, project, loop, item, builder);
  if (plan.phase === "proposed") {
    if (specHeld(item)) return null;
    return startPlan(ctx, project, loop, item, builder);
  }
  const part = currentPart(plan);
  if (plan.phase !== "building" || !part || part.state !== "building") return null;
  if (!part.sentAt) return sendPart(ctx, project, loop, item, part);
  // Wait until its agent has taken a turn since it was sent the part.
  const unseen =
    builder?.status === "idle" && Date.parse(builder.updatedAt) <= Date.parse(part.sentAt);
  if (unseen) return loop;
  // Its agent says the part can't be built as planned: no resend, the plan is revised.
  if (builder && !isBusy(builder) && recordBlocked(ctx, item, part, builder)) {
    return advanceRevision(ctx, project, loop, ctx.store.item(item.id) ?? item, builder);
  }
  return null;
}

/** An analysis that decided `plan`, and no plan yet: remind the analyst once, then fail. */
async function awaitPlan(
  ctx: FactoryContext,
  loop: FactoryLoop,
  item: FactoryItem,
  builder: Session | undefined,
): Promise<FactoryLoop | null> {
  if (builder?.status !== "idle") return null;
  const asked = item.nudges.builder_plan;
  if (!asked) {
    const at = ctx.now().toISOString();
    ctx.store.updateItem(item.id, (i) => ({ ...i, nudges: { ...i.nudges, builder_plan: at } }));
    await ctx.sessions.message(builder.id, PLAN_NUDGE);
    return loop;
  }
  if (stoppedSinceNudge(builder, asked, ctx.now(), loop.tuning)) {
    return failItem(ctx, loop, item, "The builder ended without its plan");
  }
  return loop;
}

/**
 * A plan approved (or needing no approval) whose first part hasn't started: it starts once no
 * other planned feature is in flight, the factory isn't paused or draining, and there is room
 * under the open pull request limit and a free agent. Meanwhile it holds no agent.
 */
async function startPlan(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  builder: Session | undefined,
): Promise<FactoryLoop | null> {
  if (!builder) return null;
  if (isBusy(builder)) return loop;
  const other = plannedInFlight(ctx, item);
  if (other) {
    note(ctx, item, waitingTurnNote(other));
    return loop;
  }
  if (loop.state === "paused" || loop.state === "draining") {
    const why = loop.state === "paused" ? "once the loop resumes" : "after the drain";
    note(ctx, item, `Plan ready: Part 1 starts ${why}`);
    return loop;
  }
  if (!finishesOpenWork(ctx, item)) {
    const wip = wipOf(ctx, project, loop);
    const ahead = buildsAhead(ctx, project.id, item);
    if (wip.openPrs + ahead >= wip.limit) {
      note(ctx, item, `Plan ready; waiting: ${wipText(wip, ahead).replace(/^F/, "f")}`);
      return loop;
    }
  }
  if (!claimSlot(ctx, project, "resume", `plan:${item.id}`, { wake: builder.id })) {
    note(ctx, item, "Plan ready: Part 1 starts when an agent is free");
    return loop;
  }
  const at = ctx.now().toISOString();
  const plan = startedPlan(item.plan as FactoryPlan, at);
  try {
    // A part is implementation work: it runs on the Mid tier when one is set (`tier-apply.ts`).
    const tier = await partTurnTier(ctx, item, builder);
    await wakeForRound(ctx, builder, partStep({ ...item, plan }), "builder", tier ?? undefined);
  } catch (error) {
    note(ctx, item, `Could not send Part 1 to its builder: ${errorMessage(error)}`);
    return loop;
  }
  ctx.store.updateItem(item.id, (i) => ({
    ...i,
    plan,
    specApproval: i.specApproval ? { ...i.specApproval, sentAt: at } : null,
    note: null,
  }));
  return loop;
}

/**
 * Send the current part to the item's agent: its builder, compacted first when its context has
 * grown, or an integrator that takes the pull request over when the builder is gone. Not while
 * the factory drains (it stops at a part boundary) or is paused.
 */
async function sendPart(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  part: PlanPart,
): Promise<FactoryLoop> {
  if (part.sends >= MAX_PART_SENDS) {
    return failItem(
      ctx,
      loop,
      item,
      `The builder pushed nothing for ${part.id} after ${part.sends} requests`,
    );
  }
  if (loop.state === "draining") {
    note(ctx, item, `Draining: stopped at the boundary before ${part.id}; it resumes later`);
    return loop;
  }
  if (loop.state === "paused") {
    note(ctx, item, `${part.id} is sent once the loop resumes`);
    return loop;
  }
  const usable = usablePrAgent(ctx, item);
  if ("awaiting" in usable) return loop;
  const agent = usable.agent;
  const index = item.plan?.current ?? 0;
  const sent = () => {
    const at = ctx.now().toISOString();
    ctx.store.updateItem(item.id, (i) =>
      i.plan
        ? {
            ...i,
            plan: withPart(i.plan, index, { sentAt: at, sends: part.sends + 1 }),
            note: `${part.id} sent to its builder`,
          }
        : i,
    );
  };
  if (!agent || agent.status === "failed" || agent.status === "stopped") {
    // Nothing to take over yet: the usual path fails it and a fresh builder starts on the part.
    if (!item.pr) return loop;
    let pr: FactoryPr;
    try {
      pr = await ctx.github.prDetails(project.id, item.pr.number);
    } catch (error) {
      note(ctx, item, `Could not read the PR: ${errorMessage(error)}`);
      return loop;
    }
    if (await startIntegrator(ctx, project, loop, item, pr, "part", [])) sent();
    return loop;
  }
  if (!repairSlot(ctx, project, item, agent)) {
    note(ctx, item, `${part.id} next: waiting for a free agent`);
    return loop;
  }
  try {
    const tier = await partTurnTier(ctx, item, agent);
    await wakeForRound(ctx, agent, partStep(item), "builder", tier ?? undefined);
  } catch (error) {
    note(ctx, item, `Could not send ${part.id} to its builder: ${errorMessage(error)}`);
    return loop;
  }
  sent();
  return loop;
}

/**
 * On the verify step, before the checks: a part that was sent but has nothing pushed yet (the PR
 * still has the change it had when the part started) goes back to its builder, which is sent it
 * again; one that was pushed is now in review. Null when verification goes on.
 */
export function partPushed(
  ctx: FactoryContext,
  loop: FactoryLoop,
  item: FactoryItem,
  pr: FactoryPr,
): FactoryLoop | null {
  const plan = item.plan;
  const part = currentPart(plan);
  if (plan?.phase !== "building" || part?.state !== "building") return null;
  const unchanged =
    part.baseHead !== null &&
    (part.baseDiff && pr.diffKey ? pr.diffKey === part.baseDiff : pr.headSha === part.baseHead);
  const index = plan.current ?? 0;
  if (unchanged) {
    ctx.store.updateItem(item.id, (i) => ({
      ...i,
      stage: "building",
      plan: i.plan ? withPart(i.plan, index, { sentAt: null }) : i.plan,
      note: `Nothing pushed for ${part.id} yet: it is sent again`,
    }));
    return loop;
  }
  ctx.store.updateItem(item.id, (i) => ({
    ...i,
    plan: i.plan ? withPart(i.plan, index, { state: "review" }) : i.plan,
  }));
  return null;
}

/** Nudges of a part that would hold up the next one. */
export function boundaryNudges(nudges: FactoryItem["nudges"], at: string): FactoryItem["nudges"] {
  const keep = Object.entries(nudges).filter(
    ([k]) =>
      !k.startsWith("fix_") &&
      ![
        "ready",
        "ready_checked",
        "merge_queued",
        "reviewer",
        "rereview_sent",
        "builder_no_pr",
      ].includes(k),
  );
  // The reviewer is asked about the next part once its builder pushes it.
  return { ...Object.fromEntries(keep), rereview_pending: at };
}

/**
 * The part's gates passed and its review approved it on the PR's head: it is done. The branch is
 * brought up to date with the default branch (no agent; a conflict goes to the builder before the
 * next part), and the next part is sent, with fresh revise rounds. After the last part, Accept.
 */
export async function partApproved(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  pr: FactoryPr,
): Promise<FactoryLoop> {
  const plan = item.plan;
  const part = currentPart(plan);
  if (!plan || !part) return loop;
  const index = plan.current ?? 0;
  const at = ctx.now().toISOString();
  const head = pr.headSha;
  const done = withPart(plan, index, {
    state: "approved",
    approvedHead: head,
    approvedAt: at,
    rounds: item.attempts,
  });
  const next = done.parts[index + 1];
  const short = head ? ` at ${head.slice(0, 7)}` : "";
  if (!next) {
    ctx.store.updateItem(item.id, (i) => ({
      ...i,
      plan: {
        ...done,
        phase: "accept",
        accept: {
          state: "asked",
          askedAt: null,
          head,
          submittedAt: null,
          summary: null,
          criteria: [],
        },
      },
      note: "Every part approved: Accept checks the whole feature",
    }));
    await prComment(
      ctx,
      project,
      pr,
      `${part.id} (${part.title}) approved${short}. Every part is approved: next, Accept checks the whole change against the feature's criteria.`,
    );
    return loop;
  }
  ctx.store.updateItem(item.id, (i) => ({
    ...i,
    stage: "building",
    attempts: 0,
    review: null,
    plan: {
      ...withPart(done, index + 1, {
        state: "building",
        baseHead: head,
        baseDiff: pr.diffKey ?? null,
        sentAt: null,
      }),
      current: index + 1,
    },
    note: `${part.id} approved; ${next.id} next`,
    nudges: boundaryNudges(i.nudges, at),
  }));
  await prComment(
    ctx,
    project,
    pr,
    `${part.id} (${part.title}) approved${short}. Next: ${next.id}, ${next.title}.`,
  );
  // Up to date with the default branch at every boundary, so conflicts are small and early.
  if (head) {
    await ctx.github.updateBranch(project.id, pr.ref.number, head).catch((error: unknown) => {
      ctx.log?.(`factory: ${item.id}: update-branch after ${part.id}: ${errorMessage(error)}`);
    });
  }
  return loop;
}

async function prComment(ctx: FactoryContext, project: Project, pr: FactoryPr, text: string) {
  await ctx.github
    .comment(project.id, pr.ref.number, `**CodeFactory software factory**: ${text}`)
    .catch((error: unknown) => ctx.log?.(`factory: comment: ${errorMessage(error)}`));
}
