import { describe, expect, it } from "vitest";
import {
  type ChecklistEntry,
  ClarifyTopic,
  checkInterview,
  citedSources,
  FactoryAnalysisReport,
  FactoryInterviewAnswerRequest,
  FactoryItem,
  FactoryTuning,
  FactoryWorkItem,
  factoryNeed,
  factoryNeedLabel,
  gateTrail,
  InboxItemKind,
  Interview,
  InterviewAnswer,
  InterviewSource,
  InterviewSubmission,
  type InterviewSubmissionInit,
  inboxWaitsOnYou,
  interviewCounts,
  interviewHeld,
  interviewLine,
  parseInterviewReply,
  pipelineStep,
  readingText,
  SpotCheckReason,
} from "../src";
import { ts } from "./fixtures";

/** Clarify (§10.1): the analyst's interview, its checklist, sources and answers. */

const roundTrip = <T>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(schema.parse(value))));

/** Every topic not applicable: an analysis with nothing to ask. */
const nothingToAsk = (): InterviewSubmissionInit => ({
  checklist: ClarifyTopic.options.map((topic) => ({
    topic,
    status: "not_applicable",
    note: "Nothing to ask",
  })),
  questions: [],
});

const asking = (): InterviewSubmissionInit => ({
  checklist: [
    { topic: "out_of_scope", status: "not_applicable", note: "A single button" },
    { topic: "edges", status: "question" },
    { topic: "failure", status: "settled", source: { kind: "file", path: "src/errors.ts" } },
    { topic: "surface", status: "question" },
    { topic: "compatibility", status: "settled", source: { kind: "context", slug: "api" } },
    { topic: "proof", status: "not_applicable", note: "Criteria are testable as written" },
  ],
  questions: [
    {
      topic: "surface",
      text: "Which columns does the export have?",
      options: ["The columns of the invoice table", "Every field of an invoice"],
      blocking: true,
      suggestion: {
        answer: "The columns of the invoice table",
        option: 0,
        source: { kind: "context", slug: "invoices/list-view" },
      },
    },
    {
      topic: "edges",
      text: "What does an empty list export?",
      options: ["A header row only", "Nothing: the button is disabled"],
      blocking: false,
      suggestion: { answer: "A header row only", option: 0, source: { kind: "none" } },
    },
  ],
});

const stored = (patch: Partial<Interview> = {}): Interview =>
  Interview.parse({
    state: "open",
    checklist: InterviewSubmission.parse(asking()).checklist,
    questions: InterviewSubmission.parse(asking()).questions.map((q, i) => ({
      ...q,
      id: `q${i + 1}`,
    })),
    askedAt: ts,
    ...patch,
  });

describe("the interview's contracts", () => {
  it("round-trips a submission, a stored interview, an answer and the form's request", () => {
    expect(roundTrip(InterviewSubmission, asking())).toEqual(InterviewSubmission.parse(asking()));
    const interview = stored();
    expect(roundTrip(Interview, interview)).toEqual(interview);
    // Defaults: nothing posted, read or sent yet; it implements once closed.
    expect(interview).toMatchObject({
      waitUntil: null,
      postedAt: null,
      lastCommentId: null,
      readings: [],
      closedAt: null,
      sentAt: null,
      next: "implement",
    });
    const answer = { text: "A header row only", by: "user", via: "issue", login: "ana", at: ts };
    expect(roundTrip(InterviewAnswer, answer)).toMatchObject({
      option: null,
      source: { kind: "none" },
      flagged: false,
      late: false,
    });
    expect(InterviewAnswer.safeParse({ ...answer, by: "robot" }).success).toBe(false);
    for (const source of [
      { kind: "context", slug: "a" },
      { kind: "vision", section: "Users" },
      { kind: "ground_truth", slug: "ground-truth/stack" },
      { kind: "file", path: "src/a.ts" },
      { kind: "answer", itemId: "i1", questionId: "q2" },
      { kind: "none" },
    ])
      expect(roundTrip(InterviewSource, source)).toEqual(source);
    expect(InterviewSource.safeParse({ kind: "web", url: "x" }).success).toBe(false);
    const form = { answers: [{ questionId: "q1", option: 1 }], version: ts };
    expect(roundTrip(FactoryInterviewAnswerRequest, form)).toEqual({
      ...form,
      restFromContext: false,
    });
    // One way to answer per question.
    const both = { answers: [{ questionId: "q1", option: 1, text: "x" }] };
    expect(FactoryInterviewAnswerRequest.safeParse(both).success).toBe(false);
    const none = { answers: [{ questionId: "q1" }] };
    expect(FactoryInterviewAnswerRequest.safeParse(none).success).toBe(false);
  });

  it("carries the interview on the analysis, and the new decisions", () => {
    const report = {
      decision: "implement",
      summary: "No export",
      spec: "A button",
      acceptanceCriteria: ["Downloads"],
      interview: asking(),
    };
    expect(roundTrip(FactoryAnalysisReport, report).interview?.questions).toHaveLength(2);
    for (const decision of ["needs_info", "needs_clarify"])
      expect(FactoryAnalysisReport.safeParse({ decision, summary: "x" }).success).toBe(true);
  });

  it("keeps stored items, tunings and work items parsing, with the new defaults", () => {
    expect(FactoryTuning.parse({}).interviewWaitHours).toBe(24);
    expect(FactoryTuning.safeParse({ interviewWaitHours: 0 }).success).toBe(false);
    expect(FactoryTuning.safeParse({ interviewWaitHours: 721 }).success).toBe(false);
    const row = FactoryWorkItem.parse({
      id: "i1",
      title: "x",
      workKey: "issue:1",
      issue: null,
      pr: null,
      score: null,
      sessionId: null,
      stage: "building",
      source: "issue",
      reason: null,
      note: null,
      updatedAt: ts,
    });
    expect(row).toMatchObject({ interview: null, mechanical: false });
    expect(FactoryItem.shape.interview.parse(undefined)).toBeNull();
    expect(FactoryItem.shape.mechanical.parse(undefined)).toBeNull();
    expect(SpotCheckReason.options).toContain("assumption");
    expect(InboxItemKind.options).toContain("interview");
    expect(
      inboxWaitsOnYou({ kind: "interview", notify: "needs_you", priority: "high" } as never),
    ).toBe(true);
  });
});

describe("checklist validation", () => {
  it("accepts every topic addressed once, with or without questions", () => {
    expect(checkInterview(InterviewSubmission.parse(nothingToAsk()))).toEqual([]);
    expect(checkInterview(InterviewSubmission.parse(asking()))).toEqual([]);
  });

  it("names a topic left out or listed twice", () => {
    const sub = InterviewSubmission.parse(nothingToAsk());
    const missing = { ...sub, checklist: sub.checklist.filter((e) => e.topic !== "proof") };
    expect(checkInterview(missing)).toEqual(["Topic `proof` is missing from the checklist."]);
    const twice = { ...sub, checklist: [...sub.checklist, sub.checklist[0] as ChecklistEntry] };
    expect(checkInterview(twice)).toEqual(["Topic `out_of_scope` is listed twice."]);
  });

  it("asks for a source, a reason, and a question where the entry says so", () => {
    const sub = InterviewSubmission.parse(asking());
    const entry = (topic: string, patch: Partial<ChecklistEntry>) => ({
      ...sub,
      checklist: sub.checklist.map((e) => (e.topic === topic ? { ...e, ...patch } : e)),
    });
    expect(checkInterview(entry("failure", { source: { kind: "none" } }))).toEqual([
      "Topic `failure` is settled without a source: name one.",
    ]);
    expect(checkInterview(entry("failure", { source: undefined }))).toHaveLength(1);
    expect(checkInterview(entry("proof", { note: "" }))).toEqual([
      "Topic `proof` is not applicable without a reason: say why.",
    ]);
    // Marked `question`, but nothing asks it.
    expect(checkInterview(entry("proof", { status: "question" }))).toEqual([
      "Topic `proof` is marked `question` but no question asks it.",
    ]);
    // A question on a topic that is settled.
    expect(
      checkInterview(
        entry("edges", { status: "settled", source: { kind: "vision", section: "Users" } }),
      ),
    ).toEqual(["Question 2 asks about `edges`, which isn't marked `question`."]);
  });

  it("refuses a suggestion that picks an option the question doesn't have", () => {
    const sub = InterviewSubmission.parse(asking());
    const [first, second] = sub.questions;
    if (!first || !second) throw new Error("two questions");
    const bad = {
      ...sub,
      questions: [{ ...first, suggestion: { ...first.suggestion, option: 2 } }, second],
    };
    expect(checkInterview(bad)).toEqual([
      "Question 1's suggestion picks option 2, which it doesn't have.",
    ]);
  });

  it("lists the sources to check, never `none`", () => {
    expect(citedSources(InterviewSubmission.parse(asking()))).toEqual([
      { kind: "file", path: "src/errors.ts" },
      { kind: "context", slug: "api" },
      { kind: "context", slug: "invoices/list-view" },
    ]);
  });
});

describe("reading an issue reply", () => {
  const questions = stored().questions;

  it("reads `N: letter` and `N: text`, one per line, quotes ignored", () => {
    const body = "> 1. Which columns?\n1: B\n2: a header row only";
    const answers = parseInterviewReply(body, questions);
    expect(answers).toEqual([
      { questionId: "q1", option: 1, text: "Every field of an invoice" },
      { questionId: "q2", option: null, text: "a header row only" },
    ]);
    expect(readingText(answers ?? [], questions)).toBe("1 B, 2 a header row only");
    // Other common forms: `1) a`, `Q2. B`, `1 - A.`
    expect(parseInterviewReply("1) a\nQ2. B", questions)).toEqual([
      { questionId: "q1", option: 0, text: "The columns of the invoice table" },
      { questionId: "q2", option: 1, text: "Nothing: the button is disabled" },
    ]);
    // A later line for the same question wins.
    expect(parseInterviewReply("1: A\n1: B", questions)?.[0]?.option).toBe(1);
  });

  it("reads a letter past the options as text", () => {
    expect(parseInterviewReply("1: D", questions)).toEqual([
      { questionId: "q1", option: null, text: "D" },
    ]);
  });

  it("leaves a looser reply to the model: prose, an unknown number, nothing", () => {
    expect(parseInterviewReply("Use the invoice table's columns please", questions)).toBeNull();
    expect(parseInterviewReply("1: A\nthanks!", questions)).toBeNull();
    expect(parseInterviewReply("3: A", questions)).toBeNull();
    expect(parseInterviewReply("> 1: A\n\n", questions)).toBeNull();
  });
});

describe("where an interview stands", () => {
  const answer = (by: "user" | "context" | "assumption") =>
    InterviewAnswer.parse({ text: "x", by, via: "form", at: ts });

  it("counts and words open, blocking, answered and assumed questions", () => {
    const open = stored();
    expect(interviewHeld({ interview: open })).toBe(true);
    expect(interviewCounts(open)).toEqual({
      total: 2,
      open: 2,
      blocking: 1,
      answered: 0,
      assumed: 0,
    });
    expect(interviewLine(interviewCounts(open), true)).toBe("2 questions · 1 blocking");
    const [q1, q2] = open.questions;
    if (!q1 || !q2) throw new Error("two questions");
    const closed = stored({
      state: "closed",
      questions: [
        { ...q1, answer: answer("user") },
        { ...q2, answer: answer("assumption") },
      ],
    });
    expect(interviewHeld({ interview: closed })).toBe(false);
    expect(interviewLine(interviewCounts(closed), false)).toBe("1 answered · 1 assumed");
    expect(interviewLine(interviewCounts(stored({ questions: [] })), false)).toBe("No questions");
  });

  it("puts a feature waiting on answers at Clarify, and its rail waits on a person", () => {
    const item = {
      stage: "building",
      type: "feature" as const,
      investigation: null,
      checks: [],
      review: null,
      interview: { state: "open" },
    };
    expect(pipelineStep(item)).toBe("clarify");
    expect(pipelineStep({ ...item, interview: { state: "closed" } })).toBe("analyze");
    const trail = gateTrail({
      type: "feature",
      step: "clarify",
      clarify: { state: "waiting", detail: "2 questions · 1 blocking" },
      pr: null,
      builderSessionId: "b",
      reviewerSessionId: null,
      activeSessionId: "b",
    });
    expect(trail.find((s) => s.step === "clarify")).toMatchObject({
      state: "waiting_person",
      current: true,
      sessionId: null,
      detail: "2 questions · 1 blocking",
    });
  });

  it("shows Clarify passed on an assumption once the work moved on", () => {
    const trail = gateTrail({
      type: "feature",
      step: "implement",
      clarify: { state: "assumed", detail: "1 answered · 1 assumed" },
      pr: null,
      builderSessionId: "b",
      reviewerSessionId: null,
      activeSessionId: "b",
    });
    expect(trail.find((s) => s.step === "clarify")?.state).toBe("passed_assumed");
  });

  it("asks a person to answer while questions wait, before a spec or a merge", () => {
    const item = {
      stage: "building" as const,
      failureKind: null,
      finishedAt: null,
      updatedAt: ts,
      attempts: 0,
    };
    const ctx = { now: Date.parse(ts), ownsOpenPr: false };
    expect(factoryNeed(item, { ...ctx, interviewOpen: 3, specPending: true })).toBe(
      "answer_interview",
    );
    expect(factoryNeed(item, { ...ctx, interviewOpen: 0 })).toBeNull();
    expect(
      factoryNeedLabel("answer_interview", { attempts: 0, prNumber: null, questions: 3 }),
    ).toBe("Answer 3 questions");
    expect(
      factoryNeedLabel("answer_interview", { attempts: 0, prNumber: null, questions: 1 }),
    ).toBe("Answer 1 question");
  });
});
