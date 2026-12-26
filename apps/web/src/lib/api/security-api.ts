import {
  SecurityClaimsResponse,
  type SecurityFixRequest,
  SecurityFixResponse,
  SecurityReport,
  SecurityResetResponse,
  SecurityStatusResponse,
  SnykTargetsResponse,
} from "@codefactory/contracts";
import type { Fetcher } from "./http";

/**
 * Snyk and Wiz (`docs/security-issues.md`): whether CodeFactory can read them, a project's open
 * security issues, the Snyk targets that match its repository, and a session that fixes chosen
 * issues. The connections are settings (`settings.snyk`, `settings.wiz`) plus keychain secrets;
 * a project links itself through `updateProject({ security })`.
 */
export interface SecurityApi {
  /** Whether each source can be read, and who the credentials are. */
  status(): Promise<SecurityStatusResponse>;
  /** The open issues Snyk and Wiz report for the project; `fresh` reads them again now. */
  report(projectId: string, fresh?: boolean): Promise<SecurityReport>;
  /** The Snyk targets whose name starts with the project's repository. */
  snykTargets(projectId: string): Promise<SnykTargetsResponse>;
  /** Every finding a fix holds: a factory batch, an automation run or a fix session. */
  claims(projectId: string): Promise<SecurityClaimsResponse>;
  /** Start a session that fixes the chosen issues. */
  fix(projectId: string, req: SecurityFixRequest): Promise<SecurityFixResponse>;
  /** Free the findings of factory batches with no open PR and no session at work (Reset). */
  reset(projectId: string): Promise<SecurityResetResponse>;
}

const enc = encodeURIComponent;

export function httpSecurityApi(http: Fetcher): SecurityApi {
  const { get, post } = http;
  return {
    status: () => get("/security", (v) => SecurityStatusResponse.parse(v)),
    report: (id, fresh) =>
      get(`/projects/${enc(id)}/security${fresh ? "?fresh=1" : ""}`, (v) =>
        SecurityReport.parse(v),
      ),
    snykTargets: (id) =>
      get(`/projects/${enc(id)}/security/snyk-targets`, (v) => SnykTargetsResponse.parse(v)),
    claims: (id) =>
      get(`/projects/${enc(id)}/security/claims`, (v) => SecurityClaimsResponse.parse(v)),
    fix: (id, req) =>
      post(`/projects/${enc(id)}/security/fix`, req, (v) => SecurityFixResponse.parse(v)),
    reset: (id) =>
      post(`/projects/${enc(id)}/security/reset`, {}, (v) => SecurityResetResponse.parse(v)),
  };
}
