import { createHash } from "node:crypto";
import {
  compareSeverity,
  type Project,
  SECURITY_BUSY_STATES,
  SECURITY_FINDINGS_MAX,
  SECURITY_SOURCE_NAMES,
  type SecurityConnection,
  type SecurityFinding,
  type SecurityFindingRef,
  type SecurityFindingWork,
  type SecurityFixRequest,
  type SecurityReport,
  SecuritySource,
  type SecuritySourceReport,
  type SnykSettings,
  type SnykTargetsResponse,
  type SonarSettings,
  StartSessionRequest,
  type StartSessionResponse,
  securityFixBrief,
  type WizSettings,
} from "@codefactory/contracts";
import { badRequest, conflict } from "../errors";
import type { SecretStore } from "../secrets";
import type { SonarTarget } from "../sonar/client";
import { type FetchLike, SecurityApiError } from "./http";
import { type SnykTargetConfig, snykIssues, snykProjects, snykSelf, snykTargets } from "./snyk";
import { sonarFindings } from "./sonar";
import { MemorySecurityStore, type SecurityFixRecord, type SecurityStorePort } from "./store";
import {
  forgetWizTokens,
  WIZ_CHECK_QUERY,
  type WizTargetConfig,
  wizFindings,
  wizQuery,
} from "./wiz";
import { type SecurityWorkSources, securityWork } from "./work";

/**
 * Issues to fix from Snyk, Wiz and SonarQube (`docs/security-issues.md`): whether the Snyk and Wiz
 * connections work (Sonar's is checked in its own settings), the open issues each source reports
 * for a project's repository, and a session that fixes the ones a person or an automation picks.
 * Read-only toward the sources; the credentials stay here.
 */

export interface SecurityServiceDeps {
  settings: () => { snyk: SnykSettings; wiz: WizSettings; sonar: SonarSettings };
  secrets: Pick<SecretStore, "get">;
  projects: { get(id: string): Project };
  /** Start an agent session (the session service's `start`). */
  startSession: (req: StartSessionRequest) => Promise<StartSessionResponse>;
  fetch?: FetchLike;
  now?: () => Date;
  /** Where the last report is kept (`schema-security.ts`); in memory when absent. */
  store?: SecurityStorePort;
}

/**
 * How old the stored report may get before the Automated Workflow reads the tools again for new
 * work. The Security tab never reads them by itself: only its Refresh does.
 */
export const FACTORY_SECURITY_REFRESH_MS = 30 * 60_000;

/**
 * How the report is read: `fresh` asks the tools now (Refresh); `maxAgeMs` asks them when the
 * stored report is older than that (the Automated Workflow). Otherwise the stored report is used,
 * and the tools are asked only when there is none yet, or it was read under other links.
 */
export interface ReportRead {
  fresh?: boolean;
  maxAgeMs?: number;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The repository's `owner/name`, from GitHub, for matching it in Snyk and Wiz. */
export function repoNameOf(project: Project): string | null {
  return project.kind === "github" ? `${project.github.owner}/${project.github.repo}` : null;
}

/** Where the security service learns which findings agents have (`security/work.ts`). */
export type WorkSourcesFor = (projectId: string) => SecurityWorkSources;

export class SecurityService {
  private readonly fetch: FetchLike;
  private readonly now: () => Date;
  private readonly store: SecurityStorePort;
  private workSources: WorkSourcesFor | undefined;

  constructor(private readonly deps: SecurityServiceDeps) {
    this.fetch = deps.fetch ?? ((url, init) => fetch(url, init));
    this.now = deps.now ?? (() => new Date());
    this.store = deps.store ?? new MemorySecurityStore();
  }

  private async snyk(): Promise<SnykTargetConfig | null> {
    const { region, orgId } = this.deps.settings().snyk;
    const token = (await this.deps.secrets.get("snyk.token"))?.trim();
    return orgId && token ? { region, orgId, token } : null;
  }

  private async wiz(): Promise<WizTargetConfig | null> {
    const { apiUrl, authUrl, clientId } = this.deps.settings().wiz;
    const clientSecret = (await this.deps.secrets.get("wiz.clientSecret"))?.trim();
    return apiUrl && clientId && clientSecret ? { apiUrl, authUrl, clientId, clientSecret } : null;
  }

  private async sonar(): Promise<SonarTarget | null> {
    const { url, organization } = this.deps.settings().sonar;
    const token = (await this.deps.secrets.get("sonar.token"))?.trim();
    return url && token ? { url, organization, token } : null;
  }

  /** Whether Snyk and Wiz can be read, and who the credentials are. */
  async status(): Promise<SecurityConnection[]> {
    forgetWizTokens();
    return Promise.all([this.snykStatus(), this.wizStatus()]);
  }

  private async snykStatus(): Promise<SecurityConnection> {
    const hasSecret = Boolean((await this.deps.secrets.get("snyk.token"))?.trim());
    const base = { source: "snyk" as const, hasSecret, user: null, error: null };
    const t = await this.snyk();
    if (!t) return { ...base, state: "unconfigured" };
    try {
      return { ...base, state: "connected", user: await snykSelf(this.fetch, t) };
    } catch (error) {
      return { ...base, state: "error", error: message(error) };
    }
  }

  private async wizStatus(): Promise<SecurityConnection> {
    const hasSecret = Boolean((await this.deps.secrets.get("wiz.clientSecret"))?.trim());
    const base = { source: "wiz" as const, hasSecret, user: null, error: null };
    const t = await this.wiz();
    if (!t) return { ...base, state: "unconfigured" };
    try {
      await wizQuery(this.fetch, t, WIZ_CHECK_QUERY, {});
      return { ...base, state: "connected", user: this.deps.settings().wiz.clientId };
    } catch (error) {
      return { ...base, state: "error", error: message(error) };
    }
  }

  /** The Snyk targets whose name starts with the project's repository, for linking. */
  async snykTargets(projectId: string): Promise<SnykTargetsResponse> {
    const project = this.deps.projects.get(projectId);
    const t = await this.snyk();
    if (!t) {
      throw badRequest(
        "Add the Snyk organization and token in Settings first",
        "snyk_not_configured",
      );
    }
    const repo = repoNameOf(project);
    if (!repo) throw badRequest("Only GitHub projects can be found in Snyk", "not_github");
    return { targets: await snykTargets(this.fetch, t, repo) };
  }

  /**
   * The open issues each source reports for the project, most severe first: the stored report,
   * or the tools read now (`ReportRead`), which is then stored.
   */
  async report(projectId: string, opts: ReportRead = {}): Promise<SecurityReport> {
    const project = this.deps.projects.get(projectId);
    const key = JSON.stringify([project.security ?? null, project.sonar ?? null]);
    const stored = this.store.report(projectId);
    const age = stored ? this.now().getTime() - Date.parse(stored.report.fetchedAt) : 0;
    const old = opts.maxAgeMs !== undefined && !(age < opts.maxAgeMs);
    if (!opts.fresh && stored && stored.key === key && !old) return stored.report;
    const sources = await Promise.all([
      this.readSnyk(project),
      this.readWiz(project),
      this.readSonar(project),
    ]);
    const report: SecurityReport = { fetchedAt: this.now().toISOString(), sources };
    this.store.saveReport(projectId, { key, report });
    return report;
  }

  private async readSnyk(project: Project): Promise<SecuritySourceReport> {
    const link = project.security?.snyk;
    const t = await this.snyk();
    if (!t) return sourceReport("snyk", "unconfigured");
    if (!link) return sourceReport("snyk", "unlinked");
    try {
      const projects = (
        await Promise.all(link.targets.map((target) => snykProjects(this.fetch, t, target.id)))
      ).flat();
      const reads = await Promise.all(projects.map((p) => snykIssues(this.fetch, t, p)));
      return sourceReport(
        "snyk",
        "ok",
        reads.flatMap((r) => r.findings),
        reads.some((r) => r.more) ? "Snyk has more issues than CodeFactory reads at once" : null,
      );
    } catch (error) {
      return sourceReport("snyk", "error", [], readError(error));
    }
  }

  private async readWiz(project: Project): Promise<SecuritySourceReport> {
    const link = project.security?.wiz;
    const t = await this.wiz();
    if (!t) return sourceReport("wiz", "unconfigured");
    if (!link) return sourceReport("wiz", "unlinked");
    try {
      const read = await wizFindings(this.fetch, t, link);
      return sourceReport(
        "wiz",
        "ok",
        read.findings,
        read.more
          ? `Wiz has more findings than CodeFactory reads at once${link.projectId ? "" : ": set the Wiz project in the project's settings to narrow them"}`
          : null,
      );
    } catch (error) {
      return sourceReport("wiz", "error", [], readError(error));
    }
  }

  private async readSonar(project: Project): Promise<SecuritySourceReport> {
    const link = project.sonar;
    const t = await this.sonar();
    if (!t) return sourceReport("sonar", "unconfigured");
    if (!link) return sourceReport("sonar", "unlinked");
    try {
      const read = await sonarFindings(this.fetch, t, link.keys);
      return sourceReport(
        "sonar",
        "ok",
        read.findings,
        read.more ? "Sonar has more issues than CodeFactory reads at once" : null,
      );
    } catch (error) {
      return sourceReport("sonar", "error", [], readError(error));
    }
  }

  /** The findings of the report that `refs` name, in their order; unknown ones are left out. */
  async findings(
    projectId: string,
    refs: readonly SecurityFindingRef[],
  ): Promise<SecurityFinding[]> {
    const report = await this.report(projectId);
    const all = new Map(
      report.sources.flatMap((s) => s.findings).map((f) => [`${f.source}:${f.id}`, f]),
    );
    return refs.flatMap((r) => all.get(`${r.source}:${r.id}`) ?? []);
  }

  /** Every open finding of the project from `sources` (all linked ones when empty). */
  async openFindings(
    projectId: string,
    sources: readonly SecuritySource[],
  ): Promise<SecurityFinding[]> {
    const report = await this.report(projectId, { fresh: true });
    const read = report.sources.filter(
      (s) =>
        (sources.length === 0 || sources.includes(s.source)) &&
        (s.state === "ok" || s.state === "error"),
    );
    if (read.length === 0) {
      const names = (sources.length ? sources : SecuritySource.options)
        .map((s) => SECURITY_SOURCE_NAMES[s])
        .join(" or ");
      throw new Error(`${names} isn't set up and linked to this project`);
    }
    if (read.every((s) => s.state === "error"))
      throw new Error(read.map((s) => s.error).join("; "));
    return read.flatMap((s) => s.findings);
  }

  /** Start a session that fixes the chosen findings; 400 when none of them is open any more. */
  async fix(projectId: string, req: SecurityFixRequest): Promise<{ sessionId: string }> {
    const project = this.deps.projects.get(projectId);
    const findings = await this.findings(projectId, req.findings);
    if (findings.length === 0) {
      throw badRequest("Those issues aren't open any more: read the list again", "findings_gone");
    }
    const report = await this.report(projectId);
    const busy = this.work(projectId, report).filter((w) => SECURITY_BUSY_STATES.includes(w.state));
    const taken = findings.filter((f) => busy.some((w) => w.source === f.source && w.id === f.id));
    if (taken.length > 0) {
      const what = taken.length === 1 ? `"${taken[0]?.title}"` : `${taken.length} of these issues`;
      throw conflict(
        `An agent is already working on ${what}: leave ${taken.length === 1 ? "it" : "them"} out`,
        "security_fix_running",
      );
    }
    const res = await this.deps.startSession(
      StartSessionRequest.parse({
        projectId: project.id,
        role: "agent",
        provider: req.provider,
        model: req.model,
        purpose: fixPurpose(findings),
        workKey: fixWorkKey(findings),
        title: fixPurpose(findings),
        input: {
          text: securityFixBrief(findings, { instructions: req.instructions }),
          attachments: [],
          from: "user",
        },
      }),
    );
    if (res.status === "conflict" || res.status === "skipped") {
      throw conflict("A session is already fixing these issues", "security_fix_running");
    }
    this.store.addFix({
      sessionId: res.sessionId,
      projectId: project.id,
      findings: findings.map((f) => ({ source: f.source, id: f.id })),
      startedAt: this.now().toISOString(),
    });
    return { sessionId: res.sessionId };
  }

  /**
   * Tell the service where the factory's items, the automation runs and the sessions are; the
   * factory is built after it. Without it, no finding counts as worked on.
   */
  useWorkSources(sources: WorkSourcesFor): void {
    this.workSources = sources;
  }

  /** Which findings of `report` agents work on, or did (`SecurityFindingWork`). */
  work(projectId: string, report: SecurityReport): SecurityFindingWork[] {
    const from = this.workSources?.(projectId);
    return from ? securityWork(projectId, report, from, this.now()) : [];
  }

  /**
   * The findings (`source:id`) of the stored report that agents have or had: a fix automation
   * leaves all of them out of its batch, so it neither duplicates work in progress nor retries a
   * fix the factory is waiting on, left on purpose, or left to a person.
   */
  async takenFindings(projectId: string): Promise<Set<string>> {
    const report = await this.report(projectId);
    return new Set(this.work(projectId, report).map((w) => `${w.source}:${w.id}`));
  }

  /** The project's Fix-button sessions started since `since` (ISO), and their findings. */
  fixes(projectId: string, since: string): SecurityFixRecord[] {
    return this.store.fixes(projectId, since);
  }
}

function readError(error: unknown): string {
  return error instanceof SecurityApiError ? error.message : message(error);
}

function sourceReport(
  source: SecuritySource,
  state: SecuritySourceReport["state"],
  findings: SecurityFinding[] = [],
  error: string | null = null,
): SecuritySourceReport {
  const sorted = [...findings].sort(
    (a, b) =>
      compareSeverity(a.severity, b.severity) ||
      (a.package?.name ?? a.file ?? "").localeCompare(b.package?.name ?? b.file ?? ""),
  );
  return {
    source,
    state,
    error,
    findings: sorted.slice(0, SECURITY_FINDINGS_MAX),
    total: findings.length,
  };
}

/** A short purpose: the one issue, or how many. */
export function fixPurpose(findings: readonly SecurityFinding[]): string {
  const [first] = findings;
  if (findings.length === 1 && first) {
    return `Fix ${first.severity} security issue: ${first.title}`.slice(0, 200);
  }
  return `Fix ${findings.length} security issues`;
}

/** The same set of findings is the same work, so it is never fixed twice at once. */
export function fixWorkKey(findings: readonly SecurityFinding[]): string {
  const ids = findings.map((f) => `${f.source}:${f.id}`).sort();
  return `security:${createHash("sha256").update(ids.join("\n")).digest("hex").slice(0, 16)}`;
}
