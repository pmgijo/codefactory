import {
  ACCEPT_FIX_ROUNDS_MAX,
  type AcceptRecord,
  checkAcceptance,
  criterionOwner,
  type FactoryAcceptanceDecisionRequest,
  type FactoryAcceptanceSubmission,
  type FactoryItem,
  type FactoryLoop,
  type FactoryPlan,
  type PlanPart,
  type Project,
  type Session,
  unconfirmedCriteria,
} from "@codefactory/contracts";
import { badRequest, conflict, errorMessage, notFound } from "../errors";
import { letGoReviewer } from "./cleanup";
import { type FactoryContext, raiseInbox, visionOf } from "./context";
import type { FactoryPr } from "./github-port";
import { stoppedSinceNudge } from "./idle";
import { stopBeforeAgentTurn } from "./item-budget";
import { failItem } from "./outcomes";
import { boundaryNudges } from "./parts";
import { ACCEPT_NUDGE, acceptPrompt } from "./prompts-plan";
import { reviewSlot, startReviewer, withReviewer } from "./reviewer";
import { wakeForRound } from "./scout-compact";
import { isBusy } from "./sessions";

/**
 * Accept (§10.1): after the last part, the reviewer that reviewed every part checks the whole
 * change against each criterion the feature started with, before anything merges. Code refuses a
 * verdict that leaves a criterion out (`checkAcceptance`). The loop then settles it: every
 * criterion met, the draft pull request is marked ready and the merge checks of the whole change
 * decide; one not met gets a fix part on the same pull request (at most two rounds, then the
 * feature stops); one the reviewer couldn't verify waits for a person in a software factory, and
 * is flagged at high priority and merged in a dark factory (a planned merge is always
 * spot-checked).
 */

const ACCEPT_INBOX = "inbox:factory-accept:";

/** The inbox item about an item's Accept. */
export const acceptInboxId = (itemId: string) => `${ACCEPT_INBOX}${itemId}`;

const NUDGE = "accept_nudge";
const RESTARTS = "accept_restart_";
const MAX_RESTARTS = 3;

function note(ctx: FactoryContext, item: FactoryItem, text: string): void {
  if (item.note !== text)
    ctx.store.updateItem(item.id, (i) => ({ ...i, note: text }), { touch: false });
}

function withAccept(item: FactoryItem, patch: Partial<NonNullable<FactoryPlan["accept"]>>) {
  const plan = item.plan as FactoryPlan;
  const accept = plan.accept ?? {
    state: "asked" as const,
    askedAt: null,
    head: null,
    submittedAt: null,
    summary: null,
    criteria: [],
  };
  return { ...plan, accept: { ...accept, ...patch } };
}

/**
 * Accept's part of the verify step, once every part is approved and its gates and review stand on
 * the head: ask the reviewer, remind it, settle its verdict, or wait for a person.
 */
export async function advanceAccept(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  pr: FactoryPr,
): Promise<FactoryLoop> {
  const accept = item.plan?.accept;
  if (!accept) {
    ctx.store.updateItem(item.id, (i) => ({ ...i, plan: withAccept(i, { state: "asked" }) }));
    return loop;
  }
  if (accept.submittedAt) return settleAccept(ctx, project, loop, item, pr);
  if (!accept.askedAt) return askReviewer(ctx, project, loop, item, pr);
  return acceptStalled(ctx, loop, item);
}

/** Ask the item's reviewer for Accept, compacted first; a fresh reviewer when it is gone. */
async function askReviewer(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  pr: FactoryPr,
): Promise<FactoryLoop> {
  const stopped = await stopBeforeAgentTurn(ctx, project, loop, item);
  if (stopped) return stopped;
  const text = acceptPrompt(item, pr.headSha);
  const at = ctx.now().toISOString();
  const asked = (i: FactoryItem): FactoryItem => {
    const { [NUDGE]: _n, ...nudges } = i.nudges;
    return {
      ...i,
      plan: withAccept(i, { askedAt: at, head: pr.headSha }),
      note: "Accept: the reviewer checks every criterion",
      nudges,
    };
  };
  const reviewer = item.reviewerSessionId
    ? ctx.repo.find(item.reviewerSessionId)?.session
    : undefined;
  if (reviewer && reviewer.status !== "failed" && !reviewer.archivedAt) {
    if (!reviewSlot(ctx, project, item, reviewer)) {
      note(ctx, item, "Accept: waiting for a free agent");
      return loop;
    }
    await wakeForRound(ctx, reviewer, text, "reviewer");
    ctx.store.updateItem(item.id, asked);
    return loop;
  }
  if (!reviewSlot(ctx, project, item)) {
    note(ctx, item, "Accept: waiting for a free agent");
    return loop;
  }
  const res = await startReviewer(ctx, project, loop, item, visionOf(project).text, pr, text);
  if ("waiting" in res) {
    note(ctx, item, `Accept: ${res.waiting}`);
    return loop;
  }
  if ("status" in res) {
    note(ctx, item, `Accept's reviewer could not start (${res.status})`);
    return loop;
  }
  ctx.store.updateItem(item.id, (i) => asked(withReviewer(i, res, at)));
  return loop;
}

/** The reviewer was asked and has no verdict yet: remind it once, then the item fails. */
async function acceptStalled(
  ctx: FactoryContext,
  loop: FactoryLoop,
  item: FactoryItem,
): Promise<FactoryLoop> {
  const askedAt = item.plan?.accept?.askedAt as string;
  const s = item.reviewerSessionId ? ctx.repo.find(item.reviewerSessionId)?.session : undefined;
  if (!s || s.status === "failed" || s.archivedAt) {
    let n = 0;
    while (item.nudges[`${RESTARTS}${n + 1}`]) n++;
    if (n >= MAX_RESTARTS) {
      return failItem(ctx, loop, item, "Accept's reviewer session failed", {
        kind: "infrastructure",
      });
    }
    const at = ctx.now().toISOString();
    ctx.store.updateItem(item.id, (i) => ({
      ...i,
      ...letGoReviewer(i),
      plan: withAccept(i, { askedAt: null }),
      nudges: { ...i.nudges, [`${RESTARTS}${n + 1}`]: at },
    }));
    return loop;
  }
  if (isBusy(s) || Date.parse(s.updatedAt) <= Date.parse(askedAt)) return loop;
  const nudged = item.nudges[NUDGE];
  if (!nudged) {
    const at = ctx.now().toISOString();
    ctx.store.updateItem(item.id, (i) => ({ ...i, nudges: { ...i.nudges, [NUDGE]: at } }));
    await ctx.sessions.message(s.id, ACCEPT_NUDGE);
    return loop;
  }
  if (stoppedSinceNudge(s, nudged, ctx.now(), loop.tuning)) {
    return failItem(ctx, loop, item, "The reviewer ended without Accept's verdict");
  }
  return loop;
}

/**
 * `factory_submit_acceptance`: the reviewer's verdict on every criterion, recorded once it is
 * complete. The loop acts on it on its next pass.
 */
export function submitAcceptance(
  ctx: FactoryContext,
  session: Session,
  sub: FactoryAcceptanceSubmission,
): { recorded: boolean; message: string } {
  const item = session.projectId
    ? ctx.store
        .items(session.projectId, ["verifying"])
        .find((i) => i.reviewerSessionId === session.id)
    : undefined;
  const accept = item?.plan?.accept;
  if (item?.plan?.phase !== "accept" || !accept?.askedAt) {
    throw badRequest("You haven't been asked for Accept on a factory item", "not_accepting");
  }
  if (accept.submittedAt) {
    return { recorded: false, message: "Already recorded: CodeFactory acts on it." };
  }
  const problems = checkAcceptance(sub, item.plan.criteria);
  if (problems.length > 0) {
    throw badRequest(
      `Nothing was recorded. Give a verdict with evidence for every criterion and call \`factory_submit_acceptance\` again:\n${problems.map((p) => `- ${p}`).join("\n")}`,
      "acceptance_incomplete",
    );
  }
  const criteria: AcceptRecord[] = sub.criteria.map((c) => ({ ...c, confirmedAt: null }));
  ctx.store.updateItem(item.id, (i) => ({
    ...i,
    plan: withAccept(i, { submittedAt: ctx.now().toISOString(), summary: sub.summary, criteria }),
  }));
  const notMet = criteria.filter((c) => c.verdict === "not_met").map((c) => c.id);
  return {
    recorded: true,
    message: notMet.length
      ? `Recorded: ${notMet.join(", ")} not met. A fix part goes to the builder; you will review it and accept again.`
      : "Recorded. You're done with this pull request unless you are asked again.",
  };
}

/** Act on Accept's verdict: a fix part, a person's confirmation, or on to the merge. */
async function settleAccept(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  pr: FactoryPr,
): Promise<FactoryLoop> {
  const plan = item.plan as FactoryPlan;
  const accept = plan.accept;
  if (!accept) return loop;
  const notMet = accept.criteria.filter((c) => c.verdict === "not_met");
  if (notMet.length > 0) return fixPart(ctx, project, loop, item, pr, notMet);
  const open = unconfirmedCriteria(accept);
  if (open.length > 0 && project.autonomyMode !== "dark_factory") {
    if (accept.state !== "waiting") {
      ctx.store.updateItem(item.id, (i) => ({ ...i, plan: withAccept(i, { state: "waiting" }) }));
    }
    raiseInbox(ctx, {
      id: acceptInboxId(item.id),
      kind: "acceptance",
      notify: "needs_you",
      projectId: item.projectId,
      issue: item.issue,
      pr: item.pr,
      title: `Confirm ${open.length} criteri${open.length === 1 ? "on" : "a"}: ${item.title}`,
      body: [
        "Accept couldn't verify these criteria. Confirm them, or ask for a fix part:",
        ...open.map((c) => `- ${c.id}. ${criterionText(plan, c.id)}\n  ${c.evidence}`),
      ].join("\n"),
    });
    note(ctx, item, `Accept: waiting for you to confirm ${open.length} criteria`);
    return loop;
  }
  const flagged = open.length > 0;
  if (flagged) {
    raiseInbox(ctx, {
      id: acceptInboxId(item.id),
      kind: "message",
      notify: "needs_you",
      priority: "high",
      projectId: item.projectId,
      issue: item.issue,
      pr: item.pr,
      title: `Factory merged unverified criteria: ${item.title}`,
      body: [
        "Accept couldn't verify these criteria. The dark factory merges it anyway and puts it on the spot-check list:",
        ...open.map((c) => `- ${c.id}. ${criterionText(plan, c.id)}\n  ${c.evidence}`),
      ].join("\n"),
    });
  } else closeAcceptInbox(ctx, item.id, "Accepted");
  const accepted = ctx.store.updateItem(item.id, (i) => ({
    ...i,
    plan: { ...withAccept(i, { state: flagged ? "flagged" : "passed" }), phase: "done" },
    note: flagged ? "Accepted with unverified criteria, flagged" : "Accepted: every criterion met",
  }));
  await prComment(
    ctx,
    project,
    pr,
    flagged
      ? `Accepted, with ${open.map((c) => c.id).join(", ")} unverified and flagged for a person.`
      : "Accepted: every criterion of the feature is met. The pull request is ready for review.",
  );
  await markPlanReady(ctx, project, accepted);
  return loop;
}

function criterionText(plan: FactoryPlan, id: string): string {
  return plan.criteria.find((c) => c.id === id)?.text ?? "";
}

/**
 * Criteria not met: a fix part owning them goes to the builder on the same pull request, built
 * and reviewed like any part, then Accept runs again. After `ACCEPT_FIX_ROUNDS_MAX` rounds the
 * feature stops for a person, its pull request open.
 */
async function fixPart(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  pr: FactoryPr,
  notMet: AcceptRecord[],
): Promise<FactoryLoop> {
  const plan = item.plan as FactoryPlan;
  const ids = notMet.map((c) => c.id);
  closeAcceptInbox(ctx, item.id, "A fix part was asked for");
  if (plan.fixRounds >= ACCEPT_FIX_ROUNDS_MAX) {
    return failItem(
      ctx,
      loop,
      item,
      `Accept: ${ids.join(", ")} still not met after ${plan.fixRounds} rounds of fix parts`,
    );
  }
  const at = ctx.now().toISOString();
  const part: PlanPart = {
    id: `P${plan.parts.length + 1}`,
    kind: "fix",
    title: `Fix ${ids.join(", ")}`.slice(0, 200),
    summary: notMet
      .map((c) => `${c.id} not met: ${c.evidence}`)
      .join("\n")
      .slice(0, 2_000),
    criteria: ids,
    proof: ids.map((id) => ({
      criterion: id,
      how:
        criterionOwner(plan, id)?.proof.find((p) => p.criterion === id)?.how ??
        "A test that shows it holds",
    })),
    expectedFiles: [],
    state: "building",
    baseHead: pr.headSha,
    baseDiff: pr.diffKey ?? null,
    sentAt: null,
    sends: 0,
    rounds: 0,
    approvedHead: null,
    approvedAt: null,
  };
  ctx.store.updateItem(item.id, (i) => ({
    ...i,
    stage: "building",
    attempts: 0,
    review: null,
    plan: {
      ...plan,
      phase: "building",
      parts: [...plan.parts, part],
      current: plan.parts.length,
      fixRounds: plan.fixRounds + 1,
      accept: null,
    },
    note: `Accept: ${ids.join(", ")} not met; fix part ${part.id} next`,
    nudges: boundaryNudges(i.nudges, at),
  }));
  await prComment(
    ctx,
    project,
    pr,
    `Accept: ${ids.join(", ")} not met. Next: fix part ${part.id}.`,
  );
  return loop;
}

/** Mark the planned feature's draft pull request ready, once, after Accept. */
export async function markPlanReady(
  ctx: FactoryContext,
  project: Project,
  item: FactoryItem,
): Promise<FactoryItem> {
  if (!item.pr || item.plan?.phase !== "done" || item.plan.readyAt) return item;
  try {
    await ctx.github.markReady(project.id, item.pr.number);
  } catch (error) {
    note(ctx, item, `Could not mark the pull request ready: ${errorMessage(error)}`);
    return item;
  }
  const at = ctx.now().toISOString();
  return ctx.store.updateItem(item.id, (i) =>
    i.plan ? { ...i, plan: { ...i.plan, readyAt: at } } : i,
  );
}

/**
 * A person's decision on Accept's unverifiable criteria (`POST .../acceptance`): confirm them, or
 * ask for a fix part (with what it must do). The loop acts on it on its next pass.
 */
export function decideAcceptance(
  ctx: FactoryContext,
  projectId: string,
  itemId: string,
  req: FactoryAcceptanceDecisionRequest,
): FactoryItem {
  const item = ctx.store.item(itemId);
  if (!item || item.projectId !== projectId) {
    throw notFound(`No factory item ${itemId}`, "item_not_found");
  }
  const accept = item.plan?.accept;
  const open = unconfirmedCriteria(accept);
  if (item.stage !== "verifying" || accept?.state !== "waiting" || open.length === 0) {
    throw conflict(`Item ${itemId} has no criteria waiting for you`, "acceptance_not_waiting");
  }
  const named = new Set(req.criteria?.length ? req.criteria : open.map((c) => c.id));
  for (const id of named) {
    if (!open.some((c) => c.id === id)) {
      throw badRequest(`\`${id}\` doesn't wait for you`, "unknown_criterion");
    }
  }
  const at = ctx.now().toISOString();
  const criteria = (accept?.criteria ?? []).map((c): AcceptRecord => {
    if (!named.has(c.id)) return c;
    if (req.decision === "confirm") return { ...c, confirmedAt: at };
    return { ...c, verdict: "not_met", evidence: `A person asked for a fix: ${req.note}` };
  });
  const updated = ctx.store.updateItem(item.id, (i) => ({
    ...i,
    plan: withAccept(i, { state: "asked", criteria }),
  }));
  if (unconfirmedCriteria(updated.plan?.accept).length === 0 || req.decision === "fix") {
    closeAcceptInbox(
      ctx,
      item.id,
      req.decision === "fix" ? "A fix part was asked for" : "Confirmed",
    );
  }
  return updated;
}

function closeAcceptInbox(ctx: FactoryContext, itemId: string, note: string): void {
  const open = ctx.inbox.find(acceptInboxId(itemId));
  if (open?.status === "open") ctx.inbox.close(open, "resolved", { note });
}

/** Resolve Accept's inbox items whose item no longer waits on a person. Each tick. */
export function settleAcceptInbox(ctx: FactoryContext, projectId: string): void {
  for (const open of ctx.inbox.list({ projectId })) {
    if (!open.id.startsWith(ACCEPT_INBOX) || open.kind !== "acceptance") continue;
    const item = ctx.store.item(open.id.slice(ACCEPT_INBOX.length));
    if (item?.stage === "verifying" && item.plan?.accept?.state === "waiting") continue;
    ctx.inbox.close(open, "resolved", { note: "Nothing waits on Accept any more" });
  }
}

async function prComment(ctx: FactoryContext, project: Project, pr: FactoryPr, text: string) {
  await ctx.github
    .comment(project.id, pr.ref.number, `**CodeFactory software factory**: ${text}`)
    .catch((error: unknown) => ctx.log?.(`factory: comment: ${errorMessage(error)}`));
}
