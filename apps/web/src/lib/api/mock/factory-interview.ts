import {
  ClarifyTopic,
  FactoryInterviewAnswerRequest,
  type FactoryInterviewAnswerRequestInit,
  type FactoryMechanical,
  type FactoryWorkItem,
  Interview,
  type InterviewAnswer,
  interviewCounts,
} from "@codefactory/contracts";

/**
 * The mock client's Clarify (§10.1): one feature waiting at Clarify with three questions (one
 * blocking, one with a context source) and an issue reply already read, and one queued feature
 * marked mechanical. Answers and the mark are kept in memory.
 */

/** The demo item whose questions wait: "Export invoices as CSV" (#158). */
export const INTERVIEW_DEMO_ITEM = "fw-30";
/** The demo item marked mechanical before it starts: "Rename Invoice to Bill" (#159). */
export const MECHANICAL_DEMO_ITEM = "fw-31";

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function demoInterview(): Interview {
  const asked = minutesAgo(95);
  return Interview.parse({
    state: "open",
    askedAt: asked,
    waitUntil: new Date(Date.parse(asked) + 24 * 3_600_000).toISOString(),
    postedAt: asked,
    repliesReadAt: minutesAgo(1),
    lastCommentId: 4,
    readings: [
      {
        commentId: 4,
        login: "maria-ops",
        by: "model",
        understood: "3 A",
        at: minutesAgo(20),
      },
    ],
    checklist: [
      { topic: "surface", status: "question" },
      { topic: "edges", status: "question" },
      { topic: "failure", status: "question" },
      ...ClarifyTopic.options
        .filter((t) => !["surface", "edges", "failure"].includes(t))
        .map((topic) => ({ topic, status: "not_applicable", note: "Covered by the issue" })),
    ],
    questions: [
      {
        id: "q1",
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
        id: "q2",
        topic: "edges",
        text: "What does an empty list export?",
        options: ["A header row only", "Nothing: the button is disabled"],
        blocking: false,
        suggestion: { answer: "A header row only", option: 0, source: { kind: "none" } },
      },
      {
        id: "q3",
        topic: "failure",
        text: "What does a person see when the export fails?",
        options: ["A toast with a retry button", "An error page"],
        blocking: false,
        suggestion: { answer: "A toast with a retry button", option: 0, source: { kind: "none" } },
        answer: {
          text: "A toast with a retry button",
          option: 0,
          by: "user",
          via: "issue",
          login: "maria-ops",
          at: minutesAgo(20),
        },
      },
    ],
  });
}

/** The mock's interviews and marks, by item. */
export function mockInterviews() {
  const interviews = new Map<string, Interview>([[INTERVIEW_DEMO_ITEM, demoInterview()]]);
  const marks = new Map<string, FactoryMechanical>([
    [
      MECHANICAL_DEMO_ITEM,
      { by: "label", login: null, at: minutesAgo(30), clearedAt: null, clearedReason: null },
    ],
  ]);

  const answer = (itemId: string, init: FactoryInterviewAnswerRequestInit): Interview => {
    const iv = interviews.get(itemId);
    if (!iv) throw new Error("This item has no interview");
    const req = FactoryInterviewAnswerRequest.parse(init);
    if (req.version && Date.parse(req.version) !== Date.parse(iv.askedAt)) {
      throw new Error("The questions changed since they were shown");
    }
    const at = new Date().toISOString();
    const given = new Map<string, InterviewAnswer>();
    for (const a of req.answers) {
      const q = iv.questions.find((x) => x.id === a.questionId);
      if (!q) throw new Error(`No question ${a.questionId}`);
      const option = a.suggestion ? q.suggestion.option : (a.option ?? null);
      const text = a.suggestion
        ? q.suggestion.answer
        : option !== null
          ? (q.options[option] ?? "")
          : (a.text ?? "");
      given.set(q.id, {
        text,
        option,
        by: "user",
        via: "form",
        login: null,
        source: { kind: "none" },
        at,
        flagged: false,
        late: iv.state === "closed",
      });
    }
    const questions = iv.questions.map((q) => {
      const mine = given.get(q.id);
      if (mine) return { ...q, answer: mine };
      if (q.answer || !req.restFromContext || q.suggestion.source.kind === "none") return q;
      return {
        ...q,
        answer: {
          text: q.suggestion.answer,
          option: q.suggestion.option,
          by: "context" as const,
          via: "auto" as const,
          login: null,
          source: q.suggestion.source,
          at,
          flagged: false,
          late: false,
        },
      };
    });
    let next: Interview = { ...iv, questions };
    // No blocking question open: the rest take their suggestions and the work goes on.
    if (next.state === "open" && interviewCounts(next).blocking === 0) {
      next = {
        ...next,
        state: "closed",
        closedAt: at,
        closedBy: "answered",
        questions: next.questions.map((q) =>
          q.answer
            ? q
            : {
                ...q,
                answer: {
                  text: q.suggestion.answer,
                  option: q.suggestion.option,
                  by: q.suggestion.source.kind === "none" ? "assumption" : "context",
                  via: "auto",
                  login: null,
                  source: q.suggestion.source,
                  at,
                  flagged: false,
                  late: false,
                },
              },
        ),
      };
    }
    interviews.set(itemId, next);
    return next;
  };

  return {
    interviewOf: (itemId: string) => interviews.get(itemId) ?? null,
    mechanicalOf: (itemId: string) => marks.get(itemId) ?? null,
    answer,
    setMechanical(itemId: string, on: boolean, stage: string) {
      if (stage !== "candidate" && stage !== "backlog") throw new Error("Its work has started");
      if (on) {
        marks.set(itemId, {
          by: "user",
          login: "you",
          at: new Date().toISOString(),
          clearedAt: null,
          clearedReason: null,
        });
      } else marks.delete(itemId);
    },
    /** The work item's interview counts and mark, as the server's status reports them. */
    workFields(itemId: string): Pick<FactoryWorkItem, "interview" | "mechanical" | "step"> | null {
      const iv = interviews.get(itemId);
      const mark = marks.get(itemId);
      if (!iv && !mark) return null;
      return {
        interview: iv ? { ...interviewCounts(iv), held: iv.state === "open" } : null,
        mechanical: Boolean(mark && !mark.clearedAt),
        step: iv?.state === "open" ? "clarify" : iv ? "implement" : "queued",
      };
    },
  };
}
