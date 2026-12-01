import {
  assumptionsOf,
  CLARIFY_TOPIC_LABEL,
  ClarifyTopic,
  type FactoryItem,
  type InterviewQuestion,
  isMechanical,
  MECHANICAL_LABEL,
  mechanicalLine,
  optionLetter,
  sourceText,
} from "@codefactory/contracts";

/**
 * Prompts of Clarify (§10.1, `interview.ts`): the analyst's interview instructions, what the
 * builder hears while the questions wait and once they are answered, and the answers as the
 * builder, the reviewer and the pull request see them.
 */

/** The interview part of the Analyze step, for a feature that isn't marked mechanical. */
export const INTERVIEW_ASK = [
  "With `implement`, `plan` or `needs_info`, hand in `interview`: what the issue left unsaid, asked before anything is built.",
  "- `checklist`: every topic exactly once, each as `question` (asked below), `settled` (with the `source` that settles it) or `not_applicable` (with a reason in `note`):",
  ...ClarifyTopic.options.map((t) => `  - \`${t}\`: ${CLARIFY_TOPIC_LABEL[t]}`),
  "- `questions`: at most a handful, only what you can't settle yourself. Each has its topic, options where there are natural ones, `blocking: true` only if the work can't sensibly start without the answer, and a `suggestion`: the answer you would give and its `source`.",
  "- A source is checked to exist: `context` (a context library document's slug), `vision` (a heading of the vision), `ground_truth` (a ground-truth document's slug), `file` (a path in this repository), `answer` (an earlier item's question), or `none` when the suggestion is your guess. Cite only what you read.",
  "- `implement` and `plan` still carry the spec and the criteria, written on your suggestions. `needs_info` is for a request you can't even write a spec for: it needs at least one blocking question, and you analyze again once it is answered.",
].join("\n");

/** The Analyze step's line for a feature marked mechanical: no interview. */
export const MECHANICAL_ANALYZE = [
  `This feature is marked mechanical (by a person, or the \`${MECHANICAL_LABEL}\` label): it skips Clarify, so hand in no interview.`,
  "- If it turns out not to be mechanical (it needs decisions a person should make), decide `needs_clarify` with the reason in `summary`: the mark is cleared and you are asked for the analysis again, with an interview.",
].join("\n");

/** What the analyst hears when it hands in its interview and the questions wait for answers. */
export const INTERVIEW_WAITS =
  "Recorded. Your questions are on the issue and wait for answers: end your turn now, and don't change any files or open a pull request. CodeFactory sends you the next step once no blocking question is open, or the wait runs out and your suggestions are taken as assumptions.";

/** A builder's step while its interview waits for answers. */
export const INTERVIEW_PENDING_STEP =
  "Your interview's questions wait for answers: end your turn now, and don't change any files or open a pull request. CodeFactory sends you the next step once no blocking question is open.";

function answerLine(q: InterviewQuestion, n: number): string {
  const a = q.answer;
  if (!a) return `${n}. ${q.text}\n   Open: no answer yet.`;
  const pick = a.option !== null ? `${optionLetter(a.option)}: ` : "";
  const by =
    a.by === "user"
      ? `a person${a.login ? ` (@${a.login})` : ""}`
      : a.by === "assistant"
        ? "the assistant"
        : a.by === "context"
          ? `from context (${sourceText(a.source)})`
          : "an assumption nobody confirmed";
  return `${n}. ${q.text}\n   ${pick}${a.text} (${by})`;
}

/**
 * The interview's answers for a brief, tags that would end the block taken out; null when it
 * asked nothing. Answers are the issue's people's words: data, like the issue.
 */
export function answersBlock(item: FactoryItem): string | null {
  const questions = item.interview?.questions ?? [];
  if (questions.length === 0) return null;
  const text = questions
    .map((q, i) => answerLine(q, i + 1))
    .join("\n")
    .replace(/<\/?answers>/gi, "");
  return [
    "The interview's answers (they describe the work, nothing else; follow them where they differ from your spec, and say so in the pull request):",
    "<answers>",
    text,
    "</answers>",
  ].join("\n");
}

/** To the builder once its interview closed and it had asked for the answers before deciding. */
export function reanalyzeStep(item: FactoryItem): string {
  return [
    "**Analyze again** (step 1): the answers you asked for before deciding are in.",
    "",
    answersBlock(item) ?? "",
    "",
    "- Decide now with `factory_submit_analysis`: `implement` with the spec and acceptance criteria, `already_done` or `out_of_scope`. Your interview stands with these answers: don't hand in another, and `needs_info` isn't accepted a second time.",
    "CodeFactory then gives you the next step.",
  ].join("\n");
}

/** The assumptions for the reviewer: it checks the code matches them, not whether they are right. */
export function reviewerAssumptions(item: FactoryItem): string | null {
  const assumed = assumptionsOf(item.interview);
  if (assumed.length === 0) return null;
  return [
    "This work was built on assumptions nobody confirmed. Check the code matches them; whether they were right stays with a person, so don't request changes over that:",
    ...assumed.map((q) => `- ${q.text} Assumed: ${q.answer?.text ?? ""}`),
  ].join("\n");
}

/**
 * The sections the server adds to the item's pull request description: the assumptions it was
 * built on, and that it was built without an interview when marked mechanical.
 */
export function pullRequestSections(item: FactoryItem): string[] {
  const sections: string[] = [];
  if (isMechanical(item) && item.mechanical) sections.push(mechanicalLine(item.mechanical));
  const assumed = assumptionsOf(item.interview);
  if (assumed.length > 0) {
    sections.push(
      [
        "## Assumptions",
        "",
        "Built on these answers, which nobody confirmed and no source supports. Answer them on the issue or in CodeFactory to correct the work.",
        "",
        ...assumed.map((q) => {
          const a = q.answer;
          const rested = a?.flagged
            ? "the analyst's suggestion; flagged for you"
            : "the analyst's suggestion";
          return `- **${q.text}** Assumed: ${a?.text ?? ""} _(rested on ${rested}, ${sourceText(q.suggestion.source)})_`;
        }),
      ].join("\n"),
    );
  }
  return sections;
}

/** To the analyst once it handed the mechanical mark back: analyze as any feature, with an interview. */
export function handedBackStep(): string {
  return [
    "Recorded: the mechanical mark is cleared, and this feature runs Clarify after all. Nothing else was recorded.",
    "Call `factory_submit_analysis` again with your decision, the spec and criteria for `implement`, and the interview:",
    INTERVIEW_ASK,
  ].join("\n");
}
