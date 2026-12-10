import { type SonarReport, sonarReportText } from "@codefactory/contracts";
import { z } from "zod";
import { defineTool, ToolError } from "../../define";
import { inGithubProject } from "../github/available";

/**
 * The report as text for an agent: what Sonar found (`sonarReportText`), the Sonar projects it
 * couldn't read, and a plain answer when there is nothing to fix or no analysis yet.
 */
export function sonarReportForAgent(report: SonarReport, number: number): string {
  const scope = report.branch ? `branch ${report.branch}` : `pull request #${number}`;
  if (report.projects.length === 0) {
    return `Sonar has no analysis of ${scope} yet (the scan may still be running, or the PR touches none of the linked Sonar projects).`;
  }
  const lines: string[] = [];
  const found = sonarReportText(report, 12_000);
  if (found) lines.push(`Sonar's quality gate, issues and hotspots for ${scope}:`, found);
  for (const p of report.projects.filter((p) => p.error)) {
    lines.push(
      `Sonar project ${p.key}${p.path ? ` (${p.path}/)` : ""} couldn't be read: ${p.error}`,
    );
  }
  if (lines.length === 0) {
    const gates = report.projects.map((p) => `${p.key}: ${p.gate ?? "unknown"}`).join(", ");
    return `Sonar reports no failing quality gate, open issues or hotspots for ${scope} (${gates}).`;
  }
  if (found) {
    lines.push(
      "A security hotspot that is safe as written needs a person to mark it reviewed in Sonar: say so rather than changing code for it.",
    );
  }
  return lines.join("\n");
}

/** `get_sonar_report` (`docs/sonar.md`): a pull request's Sonar details, read on the server. */
export const getSonarReportTool = defineTool({
  name: "get_sonar_report",
  description:
    "Get what SonarQube/SonarCloud found on a pull request: the quality gate's failing conditions (coverage, duplication, remediation effort), the open issues (file:line rule [severity]: message) and the security hotspots to review. CodeFactory reads Sonar on your behalf with its own credentials; don't call the Sonar server yourself. `number` defaults to your session's PR. A report is reused for two minutes per head commit unless `fresh`.",
  roles: ["agent", "pm"],
  scope: "project",
  isAvailable: (services, caller) => {
    if (!inGithubProject(services, caller)) return false;
    if (!caller?.projectId) return true;
    try {
      return Boolean(services.projects.get(caller.projectId).sonar);
    } catch {
      return false;
    }
  },
  input: z.object({
    number: z.int().positive().optional().describe("PR number"),
    fresh: z
      .boolean()
      .optional()
      .describe("Read Sonar again instead of reusing a report up to 2 minutes old"),
  }),
  handler: async (input, { services, projectId, sessionId }) => {
    const session = sessionId ? services.sessionRepo.find(sessionId)?.session : undefined;
    const number = input.number ?? session?.pr?.number;
    if (!number) throw new ToolError("You have no pull request yet; pass `number`");
    const report = await services.sonar.report(projectId, number, { fresh: input.fresh });
    return sonarReportForAgent(report, number);
  },
});
