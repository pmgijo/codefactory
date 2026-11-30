import {
  type FactoryInterviewAnswerRequest,
  type FactoryItem,
  type FactoryLoop,
  type InterviewAnswer,
  optionLetter,
  type Project,
  type Session,
} from "@codefactory/contracts";
import { badRequest, conflict, errorMessage, notFound } from "../errors";
import type { FactoryContext } from "./context";
import { applyAnswers, closeInterview, suggestedAnswer } from "./interview";
import { readReplies } from "./interview-replies";
import { implementStep } from "./prompts";
import { reanalyzeStep } from "./prompts-clarify";
import { planStep } from "./prompts-plan";
import { SPEC_AWAITS_APPROVAL } from "./prompts-spec";
import { isBusy } from "./sessions";
import { claimSlot } from "./slots";
import { approvalOnSubmit, raiseSpecInbox, specGateOn } from "./spec-approval";
import { startImplementation } from "./tier-apply";
import { buildsAhead, finishesOpenWork, wipOf, wipText } from "./wip";

/**
 * Clarify in the loop (§10.1): while an interview waits, the building step holds the item
 * (`advanceInterview`), reads trusted replies on the issue, and closes it once no blocking
 * question is open or the wait ran out. The builder is then sent its next step, behind a free
 * agent slot like any turn the loop starts: Implement with the answers, the spec's approval when
 * that is on, or a fresh analysis when it asked for the answers first. Also the form's answers,
 * and a late answer to an assumption (§7.6).
 */

/**
 * The builder's next step once its interview closed: analyze again (`needs_info`), wait for the
 * spec's approval (recorded here, with its inbox item), or Implement with the answers.
 */
export function stepAfterInterview(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
): { item: FactoryItem; next: string; waitsForSpec: boolean } {
  if (item.interview?.next === "reanalyze") {
    return { item, next: reanalyzeStep(item), waitsForSpec: false };
  }
  // Planned: the parts come next; the spec waits for its approval with them (`plan.ts`).
  if (item.investigation?.outcome === "plan" && !item.plan) {
    return { item, next: planStep(item), waitsForSpec: false };
  }
  if (specGateOn(project, loop)) {
    const updated = ctx.store.updateItem(item.id, (i) => ({
      ...i,
      specApproval: approvalOnSubmit(ctx, i, true),
      note: "Waiting for you to approve the spec",
    }));
    raiseSpecInbox(ctx, updated);
    return { item: updated, next: SPEC_AWAITS_APPROVAL, waitsForSpec: true };
  }
  return { item, next: implementStep(item), waitsForSpec: false };
}

function note(ctx: FactoryContext, item: FactoryItem, text: string): void {
  if (item.note !== text)
    ctx.store.updateItem(item.id, (i) => ({ ...i, note: text }), { touch: false });
}

function markSent(ctx: FactoryContext, item: FactoryItem, at: string): FactoryItem {
  return ctx.store.updateItem(item.id, (i) => {
    if (!i.interview) return i;
    // A fresh analysis gets the Analyze reminder afresh.
    const { builder_investigate: _asked, ...nudges } = i.nudges;
    return {
      ...i,
      interview: { ...i.interview, sentAt: at },
      note: null,
      nudges: i.interview.next === "reanalyze" ? nudges : i.nudges,
    };
  });
}

/**
 * The interview's part of the building step (`advanceBuilding`): the loop when it owns this tick
 * (questions wait, or the step after them waits to reach the builder), or null when building goes
 * on as usual. A builder that is gone takes the usual path; a fresh one's brief carries the step.
 */
export async function advanceInterview(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  builder: Session | undefined,
): Promise<FactoryLoop | null> {
  if (!item.interview) return null;
  if (item.interview.state === "open") {
    const until = item.interview.waitUntil;
    if (until && ctx.now().getTime() >= Date.parse(until)) {
      item = await closeInterview(ctx, item, "timeout");
    } else {
      item = await readReplies(ctx, item);
    }
    if (item.interview?.state === "open") {
      note(ctx, item, "Waiting for answers to its questions");
      return loop;
    }
  }
  const iv = item.interview;
  if (!iv || !builder) return null;
  // Closed when it was handed in (nothing blocking, or a dark factory): the answer to the
  // analyst's call was its next step, in the same turn.
  if (iv.closedBy === "no_wait" || iv.closedBy === "unattended") return null;
  if (iv.sentAt) {
    // Wait until the builder has taken a turn since it was sent the step.
    const unseen =
      builder.status === "idle" && Date.parse(builder.updatedAt) <= Date.parse(iv.sentAt);
    return unseen ? loop : null;
  }
  // A builder started after the interview closed had its step in its brief.
  if (iv.closedAt && Date.parse(builder.createdAt) > Date.parse(iv.closedAt)) {
    markSent(ctx, item, builder.createdAt);
    return null;
  }
  if (isBusy(builder)) return loop;
  if (loop.state === "paused") {
    note(ctx, item, "Questions settled: the builder carries on once the loop resumes");
    return loop;
  }
  const building =
    iv.next === "implement" && !specGateOn(project, loop) && item.investigation?.outcome !== "plan";
  // A build that will open a PR needs room under the limit, after the builds ahead of it.
  if (building && !finishesOpenWork(ctx, item)) {
    const wip = wipOf(ctx, project, loop);
    const ahead = buildsAhead(ctx, project.id, item);
    if (wip.openPrs + ahead >= wip.limit) {
      note(ctx, item, `Questions settled; waiting: ${wipText(wip, ahead).replace(/^F/, "f")}`);
      return loop;
    }
  }
  const step = stepAfterInterview(ctx, project, loop, item);
  if (step.waitsForSpec) {
    // The spec's approval takes over; the builder stays idle until a person decides.
    markSent(ctx, step.item, ctx.now().toISOString());
    ctx.store.updateItem(item.id, (i) => ({ ...i, note: "Waiting for you to approve the spec" }));
    return loop;
  }
  if (!claimSlot(ctx, project, "resume", `interview:${item.id}`, { wake: builder.id })) {
    note(ctx, item, "Questions settled: the builder carries on when an agent is free");
    return loop;
  }
  try {
    // The implementation starts on the Implement tier when one is set (`tier-apply.ts`); a fresh
    // analysis stays on the model it has.
    if (iv.next === "implement") await startImplementation(ctx, item, builder, step.next);
    else await ctx.sessions.startTurn(builder.id, step.next);
  } catch (error) {
    note(ctx, item, `Could not send the answers to its builder: ${errorMessage(error)}`);
    return loop;
  }
  markSent(ctx, item, ctx.now().toISOString());
  return loop;
}

/** A person's answer on the form, from what they picked, typed or took. */
function formAnswer(
  q: NonNullable<FactoryItem["interview"]>["questions"][number],
  a: FactoryInterviewAnswerRequest["answers"][number],
  at: string,
): InterviewAnswer {
  if (a.suggestion) {
    return { ...suggestedAnswer(q, at, false), by: "user", via: "form", source: { kind: "none" } };
  }
  if (a.option !== undefined) {
    const text = q.options[a.option];
    if (text === undefined) {
      throw badRequest(
        `Question ${q.id} has no option ${optionLetter(a.option)}`,
        "unknown_option",
      );
    }
    return base(text, a.option, at);
  }
  return base(a.text ?? "", null, at);
}

function base(text: string, option: number | null, at: string): InterviewAnswer {
  return {
    text,
    option,
    by: "user",
    via: "form",
    login: null,
    source: { kind: "none" },
    at,
    flagged: false,
    late: false,
  };
}

/**
 * A person's answers on the form (`POST .../interview`). While the interview waits, they are
 * recorded and it closes once no blocking question is open. After it closed, an answer replaces
 * an assumption or an answer from context (Answer now): a late answer, sent to the builder as a
 * revision while the pull request is open, or filed as a follow-up issue after the merge.
 */
export async function answerInterview(
  ctx: FactoryContext,
  projectId: string,
  itemId: string,
  req: FactoryInterviewAnswerRequest,
): Promise<FactoryItem> {
  const item = ctx.store.item(itemId);
  if (!item || item.projectId !== projectId) {
    throw notFound(`No factory item ${itemId}`, "item_not_found");
  }
  const iv = item.interview;
  if (!iv) throw conflict(`Item ${itemId} has no interview`, "no_interview");
  if (req.version && Date.parse(req.version) !== Date.parse(iv.askedAt)) {
    throw conflict(
      "The questions changed since they were shown: read them again, then answer",
      "interview_changed",
    );
  }
  const at = ctx.now().toISOString();
  const late = iv.state === "closed";
  const answers: Array<{ questionId: string; answer: InterviewAnswer }> = [];
  for (const a of req.answers) {
    const q = iv.questions.find((x) => x.id === a.questionId);
    if (!q) throw badRequest(`No question ${a.questionId}`, "unknown_question");
    // After the work went on, only what nobody confirmed can still be answered.
    if (late && q.answer && q.answer.by !== "assumption" && q.answer.by !== "context") {
      throw conflict(`Question ${q.id} was answered by a person already`, "already_answered");
    }
    answers.push({ questionId: q.id, answer: { ...formAnswer(q, a, at), late } });
  }
  if (req.restFromContext && !late) {
    const given = new Set(answers.map((a) => a.questionId));
    for (const q of iv.questions) {
      if (q.answer || given.has(q.id) || q.suggestion.source.kind === "none") continue;
      answers.push({ questionId: q.id, answer: suggestedAnswer(q, at, false) });
    }
  }
  if (answers.length === 0) throw badRequest("No answers given", "no_answers");
  const updated = await applyAnswers(ctx, item, answers);
  if (late) await sendLateAnswers(ctx, updated, answers);
  return updated;
}

/**
 * A late answer (§7.6): to the builder as a revision while the work is still open, or a follow-up
 * issue linked to the pull request after the merge. Before the build starts, the builder's step
 * already carries it.
 */
async function sendLateAnswers(
  ctx: FactoryContext,
  item: FactoryItem,
  answers: ReadonlyArray<{ questionId: string; answer: InterviewAnswer }>,
): Promise<void> {
  const questions = item.interview?.questions ?? [];
  const lines = answers.map(({ questionId, answer }) => {
    const q = questions.find((x) => x.id === questionId);
    return `- ${q?.text ?? questionId} Answer: ${answer.text}`;
  });
  try {
    if (item.stage === "merged" && item.pr) {
      await ctx.github.createIssue(item.projectId, {
        title: `Follow-up to #${item.pr.number}: a late answer to ${item.title}`.slice(0, 200),
        body: [
          `#${item.pr.number} was built on assumptions. A person answered after it merged:`,
          "",
          ...lines,
          "",
          "Change the work where these answers differ from what was assumed.",
        ].join("\n"),
        labels: [],
      });
      return;
    }
    const open = item.stage === "building" || item.stage === "verifying";
    if (open && item.builderSessionId && item.investigation && item.interview?.sentAt) {
      await ctx.sessions.message(
        item.builderSessionId,
        [
          "**Revise**: a person answered questions you built on assumptions. Change the work where it differs, push, and keep the pull request up to date:",
          "<answers>",
          ...lines.map((l) => l.replace(/<\/?answers>/gi, "")),
          "</answers>",
        ].join("\n"),
      );
    }
  } catch (error) {
    ctx.log?.(`factory: ${item.id}: late answer: ${errorMessage(error)}`);
  }
}
