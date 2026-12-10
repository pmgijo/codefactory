import type { AnyServerTool } from "../../define";
import { listSecurityIssuesTool } from "./security-issues";
import { getSnykPrReportTool } from "./snyk-pr-report";
import { getSonarReportTool } from "./sonar-report";

/**
 * Security tools (`docs/sonar.md`, `docs/security-issues.md`): what Sonar, Snyk and Wiz report,
 * read by the server with its own credentials so agents never hold them.
 */
export const securityTools: AnyServerTool[] = [
  getSonarReportTool,
  getSnykPrReportTool,
  listSecurityIssuesTool,
];
