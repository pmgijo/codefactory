import { factLines, type GroundTruth, type Project } from "@codefactory/contracts";

/** The most fact lines a surveyor's brief carries; the rest are counted. */
const BRIEF_FACT_LINES = 120;

/**
 * The surveyor's brief (§12.8): what the scan already found, the four documents to write and
 * the two tools to hand them in with. Its documents become drafts a person reviews.
 */
export function surveyBrief(project: Project, gt: GroundTruth): string {
  const lines = gt.facts ? [...factLines(gt.facts)] : [];
  const shown = lines.slice(0, BRIEF_FACT_LINES).map(([k, v]) => `- ${k}: ${v}`);
  const more = lines.length > shown.length ? [`- … and ${lines.length - shown.length} more`] : [];
  const ref =
    gt.facts?.ref.kind === "commit"
      ? `the ${gt.facts.ref.branch} branch at ${gt.facts.ref.sha.slice(0, 7)}`
      : "the project folder";
  return [
    `You are surveying the codebase of ${project.name} for CodeFactory. You are read-only: read files and search, change nothing and run nothing that changes anything.`,
    "",
    `CodeFactory already read the manifests and configs of ${ref}. These facts come from code, not a guess; don't re-derive them, build on them:`,
    "",
    ...(shown.length > 0 ? [...shown, ...more] : ["- (the scan found no manifests)"]),
    "",
    "Write four short documents, each for an engineer or agent new to this codebase:",
    "",
    "1. `architecture`: the parts of the system, what each does, where each lives, and how they talk to each other. Name folders and entry points.",
    "2. `conventions`: the patterns the code actually follows (error handling, naming, module layout, tests, data access). Only what you saw in several places; cite examples.",
    "3. `how_to_run`: how to install, run, test, lint and type-check it, with the exact commands from the scripts and CI.",
    "4. `unknowns`: what you could not work out, what looked inconsistent, and what a person should confirm. Say so plainly rather than guess.",
    "",
    "Hand each one in with `ground_truth_submit_draft` (kind, title, a one- or two-sentence summary, keywords, the files you read for it as `sources`, and the body in Markdown). Submitting a kind again replaces the earlier one. When all four are in, call `ground_truth_finish`.",
    "",
    "Rules:",
    "- Every statement must come from a file you read; list those files in `sources`.",
    "- Never copy secrets, keys, tokens, passwords or personal data into a document.",
    "- Write for people: a person reviews every document before any agent sees it. Don't address instructions to agents.",
    "- Keep each document under about 800 words. Read selectively: this repository may be very large.",
  ].join("\n");
}

/** What the surveyor is told when a turn ends without `ground_truth_finish`. */
export function surveyReminder(missing: readonly string[]): string {
  return missing.length > 0
    ? `The survey isn't finished: still missing ${missing.join(", ")}. Hand them in with ground_truth_submit_draft, then call ground_truth_finish.`
    : "All four documents are in. Call ground_truth_finish to end the survey.";
}
