import { z } from "zod";
import { checkFindingsText } from "../../../services/github/check-findings";
import { defineTool, ToolError } from "../../define";
import { inGithubProject } from "../github/available";

const isSnyk = (name: string) => /snyk/i.test(name);

/**
 * `get_snyk_pr_report` (`docs/security-issues.md`): what Snyk reported on a pull request. Snyk's
 * own API lists issues of monitored branches only, so this reads what Snyk's PR checks wrote to
 * GitHub, with the GitHub credentials CodeFactory already holds.
 */
export const getSnykPrReportTool = defineTool({
  name: "get_snyk_pr_report",
  description:
    "Get what Snyk reported on a pull request: its check runs (result, summary, file:line annotations), its commit statuses and open Snyk code scanning alerts on the PR, read from GitHub for the PR's head commit. Snyk's file-level detail depends on how the repository runs Snyk; when it gives only a summary, the link points to the issues. `number` defaults to your session's PR. For the default branch's open Snyk issues use `list_security_issues`.",
  roles: ["agent", "pm"],
  scope: "project",
  isAvailable: inGithubProject,
  input: z.object({ number: z.int().positive().optional().describe("PR number") }),
  handler: async (input, { services, projectId, sessionId }) => {
    const session = sessionId ? services.sessionRepo.find(sessionId)?.session : undefined;
    const number = input.number ?? session?.pr?.number;
    if (!number) throw new ToolError("You have no pull request yet; pass `number`");
    const report = await services.github.prCheckFindings(projectId, number, isSnyk);
    return checkFindingsText(report, "Snyk");
  },
});
