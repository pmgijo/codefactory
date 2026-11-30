import { SurveyDraftSubmission } from "@codefactory/contracts";
import { z } from "zod";
import type { AppServices } from "../../services/container";
import { type AnyServerTool, defineTool, type ToolAvailabilityContext } from "../define";

/**
 * The surveyor's tools (§12.8). Listed to, and accepted from, only the session that holds a
 * running survey; they act on that survey, so no input names a project or a slug.
 */
function forSurveyor(services: AppServices, caller?: ToolAvailabilityContext): boolean {
  if (!caller) return true;
  return Boolean(caller.sessionId && services.groundTruthSurveys.held(caller.sessionId));
}

const submitDraft = defineTool({
  name: "ground_truth_submit_draft",
  description:
    "Hand in one survey document: architecture, conventions, how_to_run or unknowns. It is saved as a draft that a person reviews before any agent sees it. Submitting the same kind again replaces it.",
  roles: ["agent"],
  scope: "session",
  alwaysLoad: true,
  isAvailable: forSurveyor,
  input: SurveyDraftSubmission,
  handler: async (input, { services, sessionId }) =>
    services.groundTruthSurveys.submitDraft(sessionId, input),
});

const finishSurvey = defineTool({
  name: "ground_truth_finish",
  description: "End the survey once your documents are handed in.",
  roles: ["agent"],
  scope: "session",
  alwaysLoad: true,
  isAvailable: forSurveyor,
  input: z.object({}),
  handler: async (_input, { services, sessionId }) => services.groundTruthSurveys.finish(sessionId),
});

export const groundTruthTools: AnyServerTool[] = [submitDraft, finishSurvey];
