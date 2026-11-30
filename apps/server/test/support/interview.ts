import { ClarifyTopic, InterviewSubmission } from "@codefactory/contracts";

/**
 * An interview with nothing to ask (§10.1 Clarify): every checklist topic not applicable. An
 * analysis that decides `implement` carries one, so tests about other steps go straight on.
 */
export const NO_QUESTIONS: InterviewSubmission = InterviewSubmission.parse({
  checklist: ClarifyTopic.options.map((topic) => ({
    topic,
    status: "not_applicable",
    note: "Nothing to ask in this test",
  })),
  questions: [],
});
