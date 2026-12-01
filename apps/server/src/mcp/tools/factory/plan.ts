import { FactoryAcceptanceSubmission, FactoryPlanSubmission } from "@codefactory/contracts";
import { defineTool } from "../../define";
import { asTool, forSession } from "./shared";

/** The tools of planned features (§10.1 Plan and Accept): the analyst's parts, Accept's verdict. */

/** `factory_submit_plan`: the analyst's ordered parts, after an analysis that decided `plan`. */
export const factorySubmitPlan = defineTool({
  name: "factory_submit_plan",
  description:
    "After your analysis decided `plan`: propose the feature's parts in build order (2 to 8, least certain first), each with the criteria it owns by id (C1, C2, …), the proof for each, and its expected files. Every criterion must be owned by a part and every part must own one; a plan that breaks a rule is refused with what to fix. The answer is Part 1, or that the plan waits.",
  roles: ["agent"],
  scope: "session",
  alwaysLoad: true,
  isAvailable: forSession((services, id) => services.factory.isBuilder(id)),
  input: FactoryPlanSubmission,
  handler: async (input, { services, sessionId }) =>
    asTool(() => services.factory.submitPlan(services.sessionRepo.get(sessionId), input)),
});

/** `factory_submit_acceptance`: Accept, the reviewer's last verdict on a planned feature. */
export const factorySubmitAcceptance = defineTool({
  name: "factory_submit_acceptance",
  description:
    "When asked for Accept on a planned feature: one verdict per criterion of the feature (`met`, `not_met` or `unverifiable`), each with its evidence (a command and its output, or a file and line), and a summary. A verdict that leaves a criterion out is refused.",
  roles: ["agent"],
  scope: "session",
  alwaysLoad: true,
  isAvailable: forSession(
    (services, id) =>
      services.sessionRepo.find(id)?.session.workKey.startsWith("factory:review:") ?? false,
  ),
  input: FactoryAcceptanceSubmission,
  handler: async (input, { services, sessionId }) =>
    asTool(() => services.factory.submitAcceptance(services.sessionRepo.get(sessionId), input)),
});
