import {
  assumptionsOf,
  type FactoryItem,
  type Interview,
  type InterviewAnswer,
  type InterviewClosedBy,
  type InterviewQuestion,
  type InterviewSubmission,
  interviewCounts,
  interviewLine,
  openQuestions,
  optionLetter,
  type Project,
  type Session,
  sourceText,
} from "@codefactory/contracts";
import { conflict, errorMessage } from "../errors";
import { type FactoryContext, raiseInbox } from "./context";
import { recordDecision } from "./unattended";

/**
 * Clarify (§10.1): a feature's interview, from the analyst's questions to the step after them.
 * In a software factory the questions go on the issue once and the item waits at Clarify while a
 * blocking question is open: no agent slot, no nudge, no room under the PRs-open limit, and it
 * doesn't hold a drain (the same holds as a spec waiting for approval). A person answers on the
 * form or in a trusted reply on the issue (`interview-replies.ts`); after `interviewWaitHours`
 * the open questions become assumptions. A dark factory answers at once from the suggestions.
 * The loop then sends the builder its next step (`interview-flow.ts`).
 */

/** Marks CodeFactory's own interview comments, which are never read as answers. */
export const INTERVIEW_MARKER = "<!-- codefactory:interview -->";

const INTERVIEW_INBOX = "inbox:factory-interview:";

/** The inbox item asking a person to answer an item's questions. */
export const interviewInboxId = (itemId: string) => `${INTERVIEW_INBOX}${itemId}`;

/** The interview as the item keeps it, from what the analyst handed in. */
export function storedInterview(
  sub: InterviewSubmission,
  opts: { at: string; next: Interview["next"]; summary: string | null },
): Interview {
  return {
    state: "open",
    checklist: sub.checklist,
    questions: sub.questions.map((q, i) => ({ ...q, id: `q${i + 1}`, answer: null })),
    askedAt: opts.at,
    waitUntil: null,
    postedAt: null,
    repliesReadAt: null,
    lastCommentId: null,
    repliesSince: null,
    readings: [],
    closedAt: null,
    closedBy: null,
    next: opts.next,
    sentAt: null,
    summary: opts.summary,
  };
}

/**
 * The answer a question takes when nobody gave one: its suggestion, from context when the
 * suggestion has a source, else an assumption (flagged when a dark factory assumed it for a
 * blocking question).
 */
export function suggestedAnswer(q: InterviewQuestion, at: string, flag: boolean): InterviewAnswer {
  const sourced = q.suggestion.source.kind !== "none";
  return {
    text: q.suggestion.answer,
    option: q.suggestion.option,
    by: sourced ? "context" : "assumption",
    via: "auto",
    login: null,
    source: sourced ? q.suggestion.source : { kind: "none" },
    at,
    flagged: !sourced && flag && q.blocking,
    late: false,
  };
}

async function comment(ctx: FactoryContext, item: FactoryItem, body: string): Promise<void> {
  if (!item.issue) return;
  await ctx.github
    .comment(item.projectId, item.issue.number, `${body}\n\n${INTERVIEW_MARKER}`)
    .catch((error: unknown) => ctx.log?.(`factory: comment: ${errorMessage(error)}`));
}

/** One question as the issue shows it: numbered, its options lettered, and the suggestion. */
function questionText(q: InterviewQuestion, n: number): string {
  const s = q.suggestion;
  const pick = s.option !== null ? `${optionLetter(s.option)}, ` : "";
  return [
    `${n}. **${q.text}**${q.blocking ? " _(blocking)_" : ""}`,
    ...q.options.map((o, i) => `   ${optionLetter(i)}. ${o}`),
    `   Suggested: ${pick}${s.answer} _(${sourceText(s.source)})_`,
  ].join("\n");
}

/** The questions, posted on the issue once. */
function questionsComment(item: FactoryItem, interview: Interview): string {
  const counts = interviewCounts(interview);
  const until = interview.waitUntil ? new Date(interview.waitUntil).toUTCString() : null;
  return [
    `**CodeFactory software factory**: before building this, ${interviewLine(counts, true)}.`,
    "",
    ...interview.questions.map((q, i) => questionText(q, i + 1)),
    "",
    "Answer in CodeFactory, or reply here if you're a trusted maintainer other than the account CodeFactory posts as: one line per question, like `1: B` or `2: a header row only`. Only replies from people with write access or the project's trusted authors count.",
    until
      ? `Unless every blocking question is answered by ${until}, the factory goes on with the suggestions, as flagged assumptions listed in the pull request.`
      : "Nothing here is blocking, so the factory goes on now with the suggestions, listed in the pull request as assumptions where no source supports them. Answer any of them to correct the work.",
  ].join("\n");
}

/** Raise (or refresh) the inbox item asking a person to answer. */
export function raiseInterviewInbox(ctx: FactoryContext, item: FactoryItem): void {
  const iv = item.interview;
  if (!iv) return;
  const counts = interviewCounts(iv);
  raiseInbox(ctx, {
    id: interviewInboxId(item.id),
    kind: "interview",
    notify: "needs_you",
    projectId: item.projectId,
    sessionId: item.builderSessionId,
    issue: item.issue,
    title: `Answer ${counts.open} question${counts.open === 1 ? "" : "s"}: ${item.title}`,
    body: [
      interviewLine(counts, true),
      "",
      ...openQuestions(iv).map((q) => `- ${q.text}${q.blocking ? " (blocking)" : ""}`),
      "",
      iv.waitUntil
        ? `Unanswered by ${new Date(iv.waitUntil).toUTCString()}, they become assumptions.`
        : "",
    ]
      .join("\n")
      .trim(),
    at: iv.askedAt,
  });
}

function closeInterviewInbox(ctx: FactoryContext, itemId: string, note: string): void {
  const open = ctx.inbox.find(interviewInboxId(itemId));
  if (open?.status === "open") ctx.inbox.close(open, "resolved", { note });
}

/**
 * Hold the item at Clarify with the interview the analyst just handed in, or close it at once:
 * a dark factory answers from the suggestions, and with no blocking question nothing waits.
 * Returns the updated item.
 */
export async function openInterview(
  ctx: FactoryContext,
  project: Project,
  item: FactoryItem,
  interview: Interview,
  waitHours: number,
): Promise<FactoryItem> {
  const dark = project.autonomyMode === "dark_factory";
  const at = ctx.now();
  const blocking = interview.questions.some((q) => q.blocking);
  const waits = !dark && blocking;
  const waitUntil = waits ? new Date(at.getTime() + waitHours * 3_600_000).toISOString() : null;
  const posted = !dark && interview.questions.length > 0 && item.issue ? at.toISOString() : null;
  let updated = ctx.store.updateItem(item.id, (i) => ({
    ...i,
    interview: { ...interview, waitUntil, postedAt: posted },
    note: waits ? "Waiting for answers to its questions" : i.note,
  }));
  if (posted && updated.interview)
    await comment(ctx, updated, questionsComment(updated, updated.interview));
  if (waits) {
    raiseInterviewInbox(ctx, updated);
    return updated;
  }
  updated = await closeInterview(ctx, updated, dark ? "unattended" : "no_wait");
  return updated;
}

/**
 * Close an open interview: every question nobody answered takes its suggestion (from context, or
 * an assumption), the inbox item is resolved, and the issue hears what was assumed. A dark
 * factory's assumption on a blocking question is flagged for the user at high priority.
 */
export async function closeInterview(
  ctx: FactoryContext,
  item: FactoryItem,
  by: InterviewClosedBy,
): Promise<FactoryItem> {
  const iv = item.interview;
  if (!iv || iv.state !== "open") return item;
  const at = ctx.now().toISOString();
  const dark = by === "unattended";
  const updated = ctx.store.updateItem(item.id, (i) => {
    if (!i.interview) return i;
    return {
      ...i,
      interview: {
        ...i.interview,
        state: "closed",
        closedAt: at,
        closedBy: by,
        questions: i.interview.questions.map((q) =>
          q.answer ? q : { ...q, answer: suggestedAnswer(q, at, dark) },
        ),
      },
      note: null,
    };
  });
  closeInterviewInbox(ctx, item.id, by === "timeout" ? "The wait ran out" : "Answered");
  const assumed = assumptionsOf(updated.interview);
  for (const q of assumed.filter((x) => x.answer?.flagged)) {
    recordDecision(
      ctx,
      { projectId: item.projectId, sessionId: item.builderSessionId },
      {
        question: `${item.title}: ${q.text}`,
        decision: q.answer?.text ?? "",
        reasoning:
          "A blocking interview question with no source for its answer: the dark factory went on with the analyst's suggestion. It is listed in the pull request's Assumptions.",
        needsHuman: true,
      },
    );
  }
  if (assumed.length > 0 && (by === "timeout" || by === "answered" || dark)) {
    const why =
      by === "timeout"
        ? "The wait for answers ran out, so the factory goes on with these assumptions:"
        : "The factory goes on with these assumptions, which nobody confirmed:";
    await comment(
      ctx,
      updated,
      [
        `**CodeFactory software factory**: ${why}`,
        "",
        ...assumed.map((q) => `- **${q.text}** ${q.answer?.text ?? ""}`),
        "",
        "They are listed in the pull request. Answer here or in CodeFactory to correct the work.",
      ].join("\n"),
    );
  }
  return updated;
}

/** Record answers on the item's questions; closes the interview once no blocking one is open. */
export async function applyAnswers(
  ctx: FactoryContext,
  item: FactoryItem,
  answers: ReadonlyArray<{ questionId: string; answer: InterviewAnswer }>,
): Promise<FactoryItem> {
  if (!item.interview || answers.length === 0) return item;
  const byId = new Map(answers.map((a) => [a.questionId, a.answer]));
  const updated = ctx.store.updateItem(item.id, (i) =>
    i.interview
      ? {
          ...i,
          interview: {
            ...i.interview,
            questions: i.interview.questions.map((q) => {
              const a = byId.get(q.id);
              return a ? { ...q, answer: a } : q;
            }),
          },
        }
      : i,
  );
  const iv = updated.interview;
  if (iv?.state !== "open") return updated;
  if (interviewCounts(iv).blocking === 0) return closeInterview(ctx, updated, "answered");
  raiseInterviewInbox(ctx, updated);
  return updated;
}

/**
 * Refuse `create_pull_request` from the builder of an item whose questions wait at Clarify:
 * nothing is built before they are answered or assumed.
 */
export function assertInterviewAllowsPr(ctx: FactoryContext, session: Session): void {
  if (!session.projectId) return;
  const item = ctx.store
    .items(session.projectId, ["building", "failed"])
    .find((i) => i.builderSessionId === session.id);
  if (item?.interview?.state !== "open") return;
  throw conflict(
    "Your interview's questions wait for answers: a pull request is opened only after they are answered or the wait runs out. End your turn now; CodeFactory sends you the next step.",
    "interview_open",
  );
}

/**
 * Resolve interview inbox items that wait for nothing any more: their item left building, was
 * retried or retyped, or its interview closed some other way. Each tick.
 */
export function settleInterviewInbox(ctx: FactoryContext, projectId: string): void {
  for (const open of ctx.inbox.list({ projectId })) {
    if (!open.id.startsWith(INTERVIEW_INBOX)) continue;
    const item = ctx.store.item(open.id.slice(INTERVIEW_INBOX.length));
    if (item?.stage === "building" && item.interview?.state === "open") continue;
    ctx.inbox.close(open, "resolved", { note: "The questions no longer wait for answers" });
  }
}
