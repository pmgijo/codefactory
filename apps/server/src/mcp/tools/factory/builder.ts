import {
  cleanLessonChecks,
  cleanLessons,
  FactoryAnalysisReport,
  FactoryReproductionReport,
  FactoryScanFindingsReport,
  LESSONS_PER_VERDICT,
  REVIEW_SUMMARY_MAX,
  ReviewVerdictSubmission,
  truncateReviewSummary,
} from "@codefactory/contracts";
import { defineTool } from "../../define";
import { asTool, forSession } from "./shared";

/** The pipelines' agent tools (§10.1): the builder's first step and the reviewer's verdict. */

/** `factory_report_reproduction`: the bug pipeline's Reproduce step. */
export const factoryReportReproduction = defineTool({
  name: "factory_report_reproduction",
  description:
    "Report the Reproduce step of the bug you are working on: `reproduced: true` with how (steps), the failing output and the path of the failing test or probe you wrote; or `reproduced: false` with what you tried and what is missing. The answer tells you the next step (Create fix), or to stop.",
  roles: ["agent"],
  scope: "session",
  alwaysLoad: true,
  isAvailable: forSession((services, id) => services.factory.isBuilder(id)),
  input: FactoryReproductionReport,
  handler: async (input, { services, sessionId }) =>
    asTool(() => services.factory.reportReproduction(services.sessionRepo.get(sessionId), input)),
});

/** `factory_report_scan_findings`: what a findings batch's pull request does with each finding. */
export const factoryReportScanFindings = defineTool({
  name: "factory_report_scan_findings",
  description:
    "For a batch of Snyk, SonarQube or Wiz findings: report, per finding id from your brief, whether your pull request fixes it (`fixed`) or leaves it (`left`, with the reason: a false positive, no fixed version yet, a breaking upgrade, needs a person's decision). Later batches don't try a left finding again until the tool reports it differently. Report every finding, before you open the pull request; report again if a revision changes one.",
  roles: ["agent"],
  scope: "session",
  alwaysLoad: true,
  isAvailable: forSession((services, id) => services.factory.isFindingsBuilder(id)),
  input: FactoryScanFindingsReport,
  handler: async (input, { services, sessionId }) =>
    asTool(() => services.factory.reportScanFindings(services.sessionRepo.get(sessionId), input)),
});

/** `factory_submit_analysis`: the feature pipeline's Analyze step. */
export const factorySubmitAnalysis = defineTool({
  name: "factory_submit_analysis",
  description:
    "Report the Analyze step of the feature request you are working on: `implement` with a short spec and testable acceptance criteria, or `already_done`, `needs_info` or `out_of_scope` with the reason. The answer tells you the next step (Implement), or to stop.",
  roles: ["agent"],
  scope: "session",
  alwaysLoad: true,
  isAvailable: forSession((services, id) => services.factory.isBuilder(id)),
  input: FactoryAnalysisReport,
  handler: async (input, { services, sessionId }) =>
    asTool(() => services.factory.submitAnalysis(services.sessionRepo.get(sessionId), input)),
});

const SUMMARY_MAX = REVIEW_SUMMARY_MAX.toLocaleString("en-US");

/**
 * `factory_submit_review`: the independent reviewer's structured verdict. A summary over
 * `REVIEW_SUMMARY_MAX` is stored truncated rather than rejected, so a verdict is never lost
 * over its length; the full text stays in the reviewer's session (its tool call). Its lessons
 * are cleaned the same way (`cleanLessons`): never a reason to reject the verdict.
 */
export const factorySubmitReview = defineTool({
  name: "factory_submit_review",
  description: `Submit your review verdict for the factory pull request you were asked to review: \`approve\`, \`request_changes\` (it goes back to the author for a revision) or \`reject\`, a specific summary (up to ${SUMMARY_MAX} characters are stored; a longer one is cut), one entry per acceptance criterion (met or not), whether it fits the vision, whether its tests are adequate (or none are needed), any security concerns (they block the merge, so never with \`approve\`), and \`followUps\`: non-blocking items that can wait for their own issue (tracked as issues once it merges; they never hold it up or go back to the author). Optionally add up to ${LESSONS_PER_VERDICT} \`lessons\`: general rules for this repository that later builders and reviewers should know, not findings about this change alone, and, only when your brief asks, \`lessonChecks\`: a one-line command that checks one of those lessons mechanically. CI on the PR's head is the authority for the full test suite: request changes only for a cause in the pull request; if only your local environment kept you from verifying it, set \`blockers: "environment"\` and you get the CI result instead. Submit one verdict; if the call is rejected for invalid input, fix what the error names and call it again.`,
  roles: ["agent"],
  scope: "session",
  alwaysLoad: true,
  isAvailable: forSession(
    (services, id) =>
      services.sessionRepo.find(id)?.session.workKey.startsWith("factory:review:") ?? false,
  ),
  input: ReviewVerdictSubmission,
  handler: async (input, { services, sessionId }) => {
    const lessons = cleanLessons(input.lessons);
    const lessonChecks = cleanLessonChecks(input.lessonChecks, lessons);
    const { lessonChecks: _proposed, ...rest } = input;
    const verdict = {
      ...rest,
      summary: truncateReviewSummary(input.summary),
      lessons,
      ...(lessonChecks.length > 0 ? { lessonChecks } : {}),
    };
    const res = await asTool(() =>
      services.factory.submitReview(services.sessionRepo.get(sessionId), verdict),
    );
    if (!res.recorded || verdict.summary === input.summary) return res;
    const length = input.summary.length.toLocaleString("en-US");
    return {
      ...res,
      message: `${res.message} Your summary was ${length} characters, so it was stored cut to ${SUMMARY_MAX}; the full text stays in this session. Don't submit it again.`,
    };
  },
});
