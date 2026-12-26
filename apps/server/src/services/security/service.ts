import { createHash } from "node:crypto";
import {
  compareSeverity,
  findingKey,
  type Project,
  SECURITY_FINDINGS_MAX,
  SECURITY_SOURCE_NAMES,
  type SecurityConnection,
  type SecurityFinding,
  type SecurityFindingClaim,
  type SecurityFindingRef,
  type SecurityFixRequest,
  type SecurityReport,
  type SecurityResetResponse,
  SecuritySource,
  type SecuritySourceReport,
  type SnykSettings,
  type SnykTargetsResponse,
  SONAR_FINDINGS_MAX,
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
import type { SecurityReportStore } from "./store";
import {
  forgetWizTokens,
  WIZ_CHECK_QUERY,
  type WizTargetConfig,
  wizFindings,
  wizQuery,
} from "./wiz";

/**
 * Issues to fix from Snyk, Wiz and SonarQube (`docs/security-issues.md`): whether the Snyk and Wiz
 * connections work (Sonar's is checked in its own settings), the open issues each source reports
 * for a project's repository, and a session that fixes the ones a person or an automation picks.
 * Read-only toward the sources; the credentials stay here.
 */

/**
 * A report is reused this long in memory unless read again on purpose. The Security tab's whole
 * report is also kept in the database (`reports`) and shown until refreshed.
 */
const REPORT_TTL_MS = 5 * 60_000;

export interface SecurityServiceDeps {
  settings: () => { snyk: SnykSettings; wiz: WizSettings; sonar: SonarSettings };
  secrets: Pick<SecretStore, "get">;
  projects: { get(id: string): Project };
  /** Start an agent session (the session service's `start`). */
  startSession: (req: StartSessionRequest) => Promise<StartSessionResponse>;
  fetch?: FetchLike;
  now?: () => Date;
  /** Every finding a fix holds in a project (`FindingClaims`). Default: none. */
  claims?: (projectId: string) => SecurityFindingClaim[];
  /**
   * Where each project's last report is kept across restarts (`store.ts`). Default: in memory
   * only, for the cache's few minutes.
   */
  reports?: SecurityReportStore;
  /** Record the findings a "Fix with a session" session fixes, on that session. */
  recordFixFindings?: (sessionId: string, findings: SecurityFindingRef[]) => void;
  /**
   * Reset: let go of the findings each holder keeps with no open pull request and no session at
   * work (the factory's batches, automation runs, fix sessions). Default: nothing to free.
   */
  release?: Array<(projectId: string) => SecurityResetResponse | Promise<SecurityResetResponse>>;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The repository's `owner/name`, from GitHub, for matching it in Snyk and Wiz. */
export function repoNameOf(project: Project): string | null {
  return project.kind === "github" ? `${project.github.owner}/${project.github.repo}` : null;
}

export class SecurityService {
  private readonly fetch: FetchLike;
  private readonly now: () => Date;
  private readonly cache = new Map<string, { at: number; report: SecurityReport }>();
  /** One source's reads (`source`), apart from whole reports. */
  private readonly sourceCache = new Map<string, { at: number; report: SecuritySourceReport }>();

  constructor(private readonly deps: SecurityServiceDeps) {
    this.fetch = deps.fetch ?? ((url, init) => fetch(url, init));
    this.now = deps.now ?? (() => new Date());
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
    this.cache.clear();
    this.sourceCache.clear();
    this.deps.reports?.forgetAll();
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

  /** The open issues each source reports for the project, most severe first. */
  async report(projectId: string, opts: { fresh?: boolean } = {}): Promise<SecurityReport> {
    const project = this.deps.projects.get(projectId);
    const link = JSON.stringify([project.security ?? null, project.sonar ?? null]);
    const key = `${projectId}:${link}`;
    const now = this.now().getTime();
    const cached = this.cache.get(key);
    if (!opts.fresh && cached && now - cached.at < REPORT_TTL_MS) return cached.report;
    // The last report read under the same links, kept across restarts: shown until a person
    // refreshes it (`fresh`), so opening the tab doesn't ask the tools again.
    const stored = opts.fresh ? null : this.deps.reports?.get(projectId);
    if (stored && stored.key === link) {
      this.cache.set(key, { at: now, report: stored.report });
      return stored.report;
    }
    const sources = await Promise.all([
      this.readSnyk(project),
      this.readWiz(project),
      this.readSonar(project),
    ]);
    const report: SecurityReport = { fetchedAt: this.now().toISOString(), sources };
    for (const [k, v] of this.cache) if (now - v.at >= REPORT_TTL_MS) this.cache.delete(k);
    this.cache.set(key, { at: now, report });
    this.deps.reports?.save(projectId, { key: link, report });
    return report;
  }

  /**
   * One source's open issues for the project, most severe first: what the factory's intake reads,
   * only from the tool it takes work from. Cached like `report`; `fresh` reads it again and
   * replaces the cached read (Check now).
   */
  async source(
    projectId: string,
    source: SecuritySource,
    opts: { fresh?: boolean } = {},
  ): Promise<SecuritySourceReport> {
    const project = this.deps.projects.get(projectId);
    const link = JSON.stringify([project.security ?? null, project.sonar ?? null]);
    const key = `${projectId}:${source}:${link}`;
    const now = this.now().getTime();
    const cached = this.sourceCache.get(key);
    if (!opts.fresh && cached && now - cached.at < REPORT_TTL_MS) return cached.report;
    const report =
      source === "snyk"
        ? await this.readSnyk(project)
        : source === "wiz"
          ? await this.readWiz(project)
          : await this.readSonar(project);
    for (const [k, v] of this.sourceCache)
      if (now - v.at >= REPORT_TTL_MS) this.sourceCache.delete(k);
    this.sourceCache.set(key, { at: now, report });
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
        SONAR_FINDINGS_MAX,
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

  /** Reset (`release`): free every held finding with no open pull request or session at work. */
  async reset(projectId: string): Promise<SecurityResetResponse> {
    this.deps.projects.get(projectId);
    const freed: SecurityResetResponse = { batches: 0, findings: 0 };
    for (const release of this.deps.release ?? []) {
      const r = await release(projectId);
      freed.batches += r.batches;
      freed.findings += r.findings;
    }
    return freed;
  }

  /** Every finding a fix holds in the project, newest first (`FindingClaims`). */
  claims(projectId: string): SecurityFindingClaim[] {
    return this.deps.claims?.(projectId) ?? [];
  }

  /**
   * Start a session that fixes the chosen findings; 400 when none of them is open any more, 409
   * when a fix is already working on one of them (its batch, run or session is building it or has
   * a pull request open). A finding whose fix merged, failed or finished can be fixed again.
   */
  async fix(projectId: string, req: SecurityFixRequest): Promise<{ sessionId: string }> {
    const project = this.deps.projects.get(projectId);
    const busy = new Set(
      this.claims(projectId)
        .filter((c) => c.state === "working" || c.state === "pr_open")
        .map((c) => findingKey(c)),
    );
    const taken = req.findings.filter((f) => busy.has(findingKey(f)));
    if (taken.length > 0) {
      throw conflict(
        `${taken.length === 1 ? "One of these issues is" : `${taken.length} of these issues are`} already being fixed: untick ${taken.length === 1 ? "it" : "them"}, or wait for that fix`,
        "findings_claimed",
      );
    }
    const findings = await this.findings(projectId, req.findings);
    if (findings.length === 0) {
      throw badRequest("Those issues aren't open any more: read the list again", "findings_gone");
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
    this.deps.recordFixFindings?.(
      res.sessionId,
      findings.map((f) => ({ source: f.source, id: f.id })),
    );
    return { sessionId: res.sessionId };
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
  max = SECURITY_FINDINGS_MAX,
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
    findings: sorted.slice(0, max),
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
