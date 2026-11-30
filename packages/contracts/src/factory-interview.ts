import { z } from "zod";
import { Id, Timestamp } from "./common";

/**
 * Clarify (§10.1): a feature's analyst hands in an interview with its analysis, so what the issue
 * left unsaid is asked before anything is built. Every checklist topic is addressed (a question,
 * settled with a source, or not applicable), and each question carries a suggested answer with
 * where it came from. Code checks the checklist and that each cited source exists; a person, the
 * project's context, or the wait running out answers the questions. The record always says who
 * answered what, and an answer nobody gave and no source supports is an assumption.
 */

/**
 * The checklist's topics:
 * - `out_of_scope`: what the work must not do or change;
 * - `edges`: empty input, limits, repeated or simultaneous use;
 * - `failure`: what a person sees when it goes wrong;
 * - `surface`: what a person opens, sees or types to use it;
 * - `compatibility`: existing behaviour, data or API that must keep working;
 * - `proof`: how each criterion will be shown to hold.
 */
export const ClarifyTopic = z.enum([
  "out_of_scope",
  "edges",
  "failure",
  "surface",
  "compatibility",
  "proof",
]);
export type ClarifyTopic = z.infer<typeof ClarifyTopic>;

/** Each topic in a few words, for the analyst's brief and the form. */
export const CLARIFY_TOPIC_LABEL: Record<ClarifyTopic, string> = {
  out_of_scope: "Out of scope: what this must not do or change",
  edges: "Edges: empty input, limits, repeated or simultaneous use",
  failure: "Failure: what a person sees when it goes wrong",
  surface: "Surface: what a person opens, sees or types to use it",
  compatibility: "Compatibility: existing behaviour, data or API that must keep working",
  proof: "Proof: how each criterion will be shown to hold",
};

/**
 * Where a suggested answer, or a settled topic, comes from. Code checks that it exists, not that
 * it supports the answer (that stays the analyst's judgement, and later the reviewer's):
 * - `context`: a document of the project's context library, by slug;
 * - `vision`: a section of the project's vision, by its heading;
 * - `ground_truth`: a document of the project's ground truth, by slug;
 * - `file`: a file in the repository, relative to its root;
 * - `answer`: an earlier answer in this project (another item's question);
 * - `none`: nothing; the suggestion is the analyst's best guess.
 */
export const InterviewSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("context"), slug: z.string().trim().min(1).max(200) }),
  z.object({ kind: z.literal("vision"), section: z.string().trim().min(1).max(200) }),
  z.object({ kind: z.literal("ground_truth"), slug: z.string().trim().min(1).max(200) }),
  z.object({ kind: z.literal("file"), path: z.string().trim().min(1).max(500) }),
  z.object({
    kind: z.literal("answer"),
    itemId: Id,
    questionId: z.string().min(1).max(10),
  }),
  z.object({ kind: z.literal("none") }),
]);
export type InterviewSource = z.infer<typeof InterviewSource>;

/** A source in a few words: "context: invoices/list-view", "no source". */
export function sourceText(source: InterviewSource): string {
  switch (source.kind) {
    case "context":
      return `context: ${source.slug}`;
    case "vision":
      return `vision: ${source.section}`;
    case "ground_truth":
      return `ground truth: ${source.slug}`;
    case "file":
      return `file: ${source.path}`;
    case "answer":
      return `earlier answer: ${source.itemId} ${source.questionId}`;
    case "none":
      return "no source";
  }
}

/** Most questions an interview may ask. */
export const INTERVIEW_QUESTIONS_MAX = 12;
/** Most options a question may offer. */
export const INTERVIEW_OPTIONS_MAX = 6;
/** Longest wait before open questions become assumptions (`FactoryTuning.interviewWaitHours`). */
export const INTERVIEW_WAIT_HOURS_MAX = 720;
/** Longest answer, typed or suggested. */
export const INTERVIEW_ANSWER_MAX = 2_000;

const AnswerText = z.string().trim().min(1).max(INTERVIEW_ANSWER_MAX);

/** The analyst's suggested answer: its text, the option it picks (if any) and its source. */
export const InterviewSuggestion = z.object({
  answer: AnswerText.describe("The answer you would give, in a sentence"),
  option: z
    .int()
    .nonnegative()
    .nullable()
    .default(null)
    .describe("The index of the option it picks (0 is A), or null"),
  source: InterviewSource.describe("Where the answer comes from; `none` when it is your guess"),
});
export type InterviewSuggestion = z.infer<typeof InterviewSuggestion>;

/** A question as the analyst asks it. */
export const InterviewQuestionInput = z.object({
  topic: ClarifyTopic.describe("The checklist topic it addresses"),
  text: z.string().trim().min(1).max(500).describe("The question, in one sentence"),
  options: z
    .array(z.string().trim().min(1).max(200))
    .max(INTERVIEW_OPTIONS_MAX)
    .default([])
    .describe("Answers to pick from (lettered A, B, ... on the issue); empty for a free answer"),
  blocking: z
    .boolean()
    .describe("True when the work can't sensibly start without the answer; else false"),
  suggestion: InterviewSuggestion,
});
export type InterviewQuestionInput = z.infer<typeof InterviewQuestionInput>;

/** How the analyst addressed one checklist topic. */
export const ChecklistEntry = z.object({
  topic: ClarifyTopic,
  status: z
    .enum(["question", "settled", "not_applicable"])
    .describe(
      "`question`: asked below; `settled`: answered by a source; `not_applicable`: why not",
    ),
  note: z
    .string()
    .trim()
    .max(1_000)
    .default("")
    .describe("What settles it, or why it doesn't apply (required for `not_applicable`)"),
  source: InterviewSource.optional().describe("For `settled`: where it is settled (not `none`)"),
});
export type ChecklistEntry = z.infer<typeof ChecklistEntry>;

/** What the analyst hands in with `factory_submit_analysis` (§7.2). */
export const InterviewSubmission = z.object({
  checklist: z
    .array(ChecklistEntry)
    .max(ClarifyTopic.options.length)
    .describe("Every checklist topic exactly once"),
  questions: z.array(InterviewQuestionInput).max(INTERVIEW_QUESTIONS_MAX).default([]),
});
export type InterviewSubmission = z.infer<typeof InterviewSubmission>;
export type InterviewSubmissionInit = z.input<typeof InterviewSubmission>;

/**
 * What is wrong with a submission, in plain words for the analyst (empty when nothing is): a
 * topic left out or repeated, a `question` topic without a question, a question whose topic isn't
 * marked `question`, `settled` without a source, `not_applicable` without a reason, or a
 * suggestion that picks an option the question doesn't have. Whether each source exists is the
 * server's check.
 */
export function checkInterview(sub: InterviewSubmission): string[] {
  const problems: string[] = [];
  const seen = new Map<ClarifyTopic, ChecklistEntry>();
  for (const entry of sub.checklist) {
    if (seen.has(entry.topic)) problems.push(`Topic \`${entry.topic}\` is listed twice.`);
    seen.set(entry.topic, entry);
    if (entry.status === "settled" && (!entry.source || entry.source.kind === "none")) {
      problems.push(`Topic \`${entry.topic}\` is settled without a source: name one.`);
    }
    if (entry.status === "not_applicable" && !entry.note) {
      problems.push(`Topic \`${entry.topic}\` is not applicable without a reason: say why.`);
    }
    if (entry.status === "question" && !sub.questions.some((q) => q.topic === entry.topic)) {
      problems.push(`Topic \`${entry.topic}\` is marked \`question\` but no question asks it.`);
    }
  }
  for (const topic of ClarifyTopic.options) {
    if (!seen.has(topic)) problems.push(`Topic \`${topic}\` is missing from the checklist.`);
  }
  sub.questions.forEach((q, i) => {
    const entry = seen.get(q.topic);
    if (entry && entry.status !== "question") {
      problems.push(
        `Question ${i + 1} asks about \`${q.topic}\`, which isn't marked \`question\`.`,
      );
    }
    const pick = q.suggestion.option;
    if (pick !== null && pick >= q.options.length) {
      problems.push(`Question ${i + 1}'s suggestion picks option ${pick}, which it doesn't have.`);
    }
  });
  return problems;
}

/** Every source a submission cites, for the server's existence check. */
export function citedSources(sub: InterviewSubmission): InterviewSource[] {
  return [
    ...sub.checklist.flatMap((e) => (e.source ? [e.source] : [])),
    ...sub.questions.map((q) => q.suggestion.source),
  ].filter((s) => s.kind !== "none");
}

/**
 * Who gave an answer: `user` (a person, on the form, on the issue or in the session),
 * `assistant` (the project's assistant on their behalf), `context` (a suggestion with a source),
 * or `assumption` (a suggestion nobody confirmed and no source supports).
 */
export const AnswerBy = z.enum(["user", "assistant", "context", "assumption"]);
export type AnswerBy = z.infer<typeof AnswerBy>;

/** Where an answer came in: the `form`, an `issue` reply, the `session`, or `auto` (code). */
export const AnswerVia = z.enum(["form", "issue", "session", "auto"]);
export type AnswerVia = z.infer<typeof AnswerVia>;

/** One question's answer. */
export const InterviewAnswer = z.object({
  text: AnswerText,
  /** The option it picks (0 is A); null for a typed answer. */
  option: z.int().nonnegative().nullable().default(null),
  by: AnswerBy,
  via: AnswerVia,
  /** The GitHub login of whoever replied on the issue; null otherwise. */
  login: z.string().nullable().default(null),
  /** What it rests on: the suggestion's source for `context`; `none` otherwise. */
  source: InterviewSource.default({ kind: "none" }),
  at: Timestamp,
  /** A dark factory's assumption on a blocking question, flagged for the user at high priority. */
  flagged: z.boolean().default(false),
  /** Given after the work went on without it (§7.6: a revise round, or a follow-up issue). */
  late: z.boolean().default(false),
});
export type InterviewAnswer = z.infer<typeof InterviewAnswer>;

/** A question as the item keeps it: the analyst's, with its id and its answer once there is one. */
export const InterviewQuestion = InterviewQuestionInput.extend({
  /** `q1`, `q2`, ... in the order asked; issue replies number them 1, 2, ... */
  id: z.string().min(1).max(10),
  answer: InterviewAnswer.nullable().default(null),
});
export type InterviewQuestion = z.infer<typeof InterviewQuestion>;

/** How a trusted issue reply was read, shown back on the form and on the issue. */
export const InterviewReading = z.object({
  commentId: z.int().nonnegative(),
  login: z.string().nullable(),
  /** `code` (`1: B` lines) or `model` (a looser reply, mapped by the utility model). */
  by: z.enum(["code", "model"]),
  /** "1 B, 2 A"; empty when nothing in it could be read as an answer. */
  understood: z.string().max(1_000),
  at: Timestamp,
});
export type InterviewReading = z.infer<typeof InterviewReading>;

/** Most readings an interview keeps (the newest). */
export const INTERVIEW_READINGS_MAX = 20;

/**
 * Why an interview closed: `answered` (no blocking question open), `timeout` (the wait ran out),
 * `unattended` (a dark factory answers at once), `no_wait` (nothing blocking was asked).
 */
export const InterviewClosedBy = z.enum(["answered", "timeout", "unattended", "no_wait"]);
export type InterviewClosedBy = z.infer<typeof InterviewClosedBy>;

/** A feature's interview (`FactoryItem.interview`). */
export const Interview = z.object({
  /** `open`: the item waits at Clarify; `closed`: it went on (every question answered or assumed). */
  state: z.enum(["open", "closed"]),
  checklist: z.array(ChecklistEntry),
  questions: z.array(InterviewQuestion).max(INTERVIEW_QUESTIONS_MAX),
  /** When the analyst asked: the interview's version, which a form's answers carry. */
  askedAt: Timestamp,
  /** When open questions become assumptions; null when nothing waits (a dark factory). */
  waitUntil: Timestamp.nullable().default(null),
  /** When the questions were posted on the issue; null before, and without an issue. */
  postedAt: Timestamp.nullable().default(null),
  /** When issue replies were last read, and the newest comment read so far. */
  repliesReadAt: Timestamp.nullable().default(null),
  lastCommentId: z.int().nonnegative().nullable().default(null),
  /**
   * The newest update time among the comments read so far: the next read asks GitHub only for
   * comments updated since (`postedAt` before any was read).
   */
  repliesSince: Timestamp.nullable().default(null),
  readings: z.array(InterviewReading).max(INTERVIEW_READINGS_MAX).default([]),
  closedAt: Timestamp.nullable().default(null),
  closedBy: InterviewClosedBy.nullable().default(null),
  /**
   * What the builder does once it closes: `implement` (the analysis decided to build) or
   * `reanalyze` (it needed the answers first, `needs_info`).
   */
  next: z.enum(["implement", "reanalyze"]).default("implement"),
  /** When the builder was sent its next step; null until the loop sends it. */
  sentAt: Timestamp.nullable().default(null),
  /** The analyst's summary when it asked for the answers before deciding (`needs_info`). */
  summary: z.string().max(2_000).nullable().default(null),
});
export type Interview = z.infer<typeof Interview>;

/** Whether an interview holds its item at Clarify. */
export function interviewHeld(item: { interview?: { state: string } | null }): boolean {
  return item.interview?.state === "open";
}

/** The questions nobody has answered yet. */
export function openQuestions(interview: Pick<Interview, "questions">): InterviewQuestion[] {
  return interview.questions.filter((q) => q.answer === null);
}

/** The answers nobody confirmed and no source supports. */
export function assumptionsOf(
  interview: Pick<Interview, "questions"> | null | undefined,
): InterviewQuestion[] {
  return (interview?.questions ?? []).filter((q) => q.answer?.by === "assumption");
}

/** An interview in counts, for the board, the form's header and the rail. */
export const InterviewCounts = z.object({
  total: z.int().nonnegative(),
  open: z.int().nonnegative(),
  /** Open questions marked blocking. */
  blocking: z.int().nonnegative(),
  answered: z.int().nonnegative(),
  assumed: z.int().nonnegative(),
});
export type InterviewCounts = z.infer<typeof InterviewCounts>;

/** An interview's counts. */
export function interviewCounts(interview: Pick<Interview, "questions">): InterviewCounts {
  const open = openQuestions(interview);
  const assumed = assumptionsOf(interview).length;
  return {
    total: interview.questions.length,
    open: open.length,
    blocking: open.filter((q) => q.blocking).length,
    answered: interview.questions.length - open.length - assumed,
    assumed,
  };
}

/** "3 questions · 1 blocking", "2 answered · 1 assumed", "No questions". */
export function interviewLine(counts: InterviewCounts, held: boolean): string {
  if (counts.total === 0) return "No questions";
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (held) {
    const open = plural(counts.open, "question");
    return counts.blocking > 0 ? `${open} · ${counts.blocking} blocking` : open;
  }
  const parts = [`${counts.answered} answered`];
  if (counts.assumed > 0) parts.push(`${counts.assumed} assumed`);
  if (counts.open > 0) parts.push(`${counts.open} open`);
  return parts.join(" · ");
}

/** The letter of option `index`: 0 is A. */
export const optionLetter = (index: number) => String.fromCharCode(65 + index);

/** One answer on the form: an option, a typed answer, or the suggestion. */
export const InterviewAnswerInput = z
  .object({
    questionId: z.string().min(1).max(10),
    option: z.int().nonnegative().optional(),
    text: AnswerText.optional(),
    suggestion: z.literal(true).optional(),
  })
  .refine(
    (a) =>
      [a.option !== undefined, a.text !== undefined, a.suggestion].filter(Boolean).length === 1,
    { message: "Give one of `option`, `text` or `suggestion`" },
  );
export type InterviewAnswerInput = z.infer<typeof InterviewAnswerInput>;

/**
 * A person's answers on the form (`POST .../interview`). `restFromContext` ("Answer the rest from
 * context") fills every other unanswered question that has a sourced suggestion and leaves the
 * rest open. `version` is the interview's `askedAt` as shown: answers to an interview asked again
 * since are refused (409 `interview_changed`).
 */
export const FactoryInterviewAnswerRequest = z.object({
  answers: z.array(InterviewAnswerInput).max(INTERVIEW_QUESTIONS_MAX).default([]),
  restFromContext: z.boolean().default(false),
  version: Timestamp.optional(),
});
export type FactoryInterviewAnswerRequest = z.infer<typeof FactoryInterviewAnswerRequest>;
export type FactoryInterviewAnswerRequestInit = z.input<typeof FactoryInterviewAnswerRequest>;
