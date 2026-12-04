import {
  type GithubPr,
  isSonarCheck,
  type Project,
  type SonarConnection,
  type SonarDetectResponse,
  type SonarLink,
  type SonarProjectReport,
  type SonarReport,
  type SonarSettings,
  sonarReportText,
} from "@codefactory/contracts";
import { badRequest } from "../errors";
import { type Exec, runTool } from "../exec";
import type { SecretStore } from "../secrets";
import {
  type FetchLike,
  readProject,
  SonarError,
  type SonarScope,
  type SonarTarget,
  sonarGet,
} from "./client";
import { detectSonarKeys } from "./detect";

/**
 * Sonar for CodeFactory (`docs/sonar.md`): whether the connection works, a pull request's quality
 * gate, issues and hotspots for each of the project's Sonar projects, and finding the keys in the
 * repository. Read-only, and the token stays on the server.
 */

/** A report is reused for the same head commit this long. */
const REPORT_TTL_MS = 2 * 60_000;
/** Sonar projects read at once. */
const PARALLEL = 6;

export interface SonarServiceDeps {
  settings: () => SonarSettings;
  secrets: Pick<SecretStore, "get">;
  projects: { get(id: string): Project };
  /** The pull request as last synced from GitHub; null when unknown. */
  pr: (projectId: string, number: number) => Promise<GithubPr | null>;
  fetch?: FetchLike;
  exec?: Exec;
  now?: () => Date;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Run `work` over `items`, `limit` at a time, keeping the order. */
async function mapLimited<T, R>(items: readonly T[], limit: number, work: (t: T) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** A failing gate first, then problems, then the rest; by folder within each. */
function rank(p: SonarProjectReport): number {
  if (p.gate === "ERROR") return 0;
  if (p.error) return 1;
  if (p.issuesTotal > 0 || p.hotspotsTotal > 0) return 2;
  return 3;
}

export class SonarService {
  private readonly fetch: FetchLike;
  private readonly exec: Exec;
  private readonly now: () => Date;
  private readonly cache = new Map<string, { at: number; report: SonarReport }>();

  constructor(private readonly deps: SonarServiceDeps) {
    this.fetch = deps.fetch ?? ((url, init) => fetch(url, init));
    this.exec = deps.exec ?? runTool;
    this.now = deps.now ?? (() => new Date());
  }

  /** The pull request as last synced from GitHub; null when unknown. */
  prOf(projectId: string, number: number): Promise<GithubPr | null> {
    return this.deps.pr(projectId, number);
  }

  /** The address and token, or null when either is missing. */
  private async target(): Promise<SonarTarget | null> {
    const { url, organization } = this.deps.settings();
    if (!url) return null;
    const token = (await this.deps.secrets.get("sonar.token"))?.trim();
    return token ? { url, organization, token } : null;
  }

  /** Whether CodeFactory can reach Sonar, who the token is and the server's version. */
  async status(): Promise<SonarConnection> {
    const { url } = this.deps.settings();
    const stored = (await this.deps.secrets.get("sonar.token"))?.trim();
    const hasToken = Boolean(stored);
    // Length and prefix only: a mangled paste shows without exposing the token.
    const shape = stored
      ? ` (stored token: ${stored.length} characters, starts "${stored.slice(0, 4)}")`
      : "";
    const base = { url, hasToken, version: null, user: null, error: null };
    const target = await this.target();
    if (!target) return { ...base, state: "unconfigured" };
    try {
      const [version, user] = await Promise.all([
        sonarGet(this.fetch, target, "/api/server/version", { text: true }).catch(() => null),
        sonarGet(this.fetch, target, "/api/users/current"),
      ]);
      const u = (user ?? {}) as { isLoggedIn?: boolean; login?: string; name?: string };
      if (u.isLoggedIn === false) {
        return {
          ...base,
          state: "error",
          error: `Sonar refused the token${shape}: check it, or make a new one`,
        };
      }
      return {
        ...base,
        state: "connected",
        version: typeof version === "string" ? version.trim().slice(0, 50) || null : null,
        user: u.name ?? u.login ?? null,
      };
    } catch (error) {
      const refused = error instanceof SonarError && error.status === 401;
      return {
        ...base,
        state: "error",
        error: refused ? `${message(error)}${shape}` : message(error),
      };
    }
  }

  /** The project's Sonar link, or a 400 when it has none. */
  private linkOf(projectId: string): { project: Project; link: SonarLink } {
    const project = this.deps.projects.get(projectId);
    if (!project.sonar)
      throw badRequest("Link the project's Sonar projects first", "sonar_not_linked");
    return { project, link: project.sonar };
  }

  /**
   * Sonar's details for pull request `number`: each linked Sonar project with an analysis for it
   * (for the PR, or its head branch when the CI analyses branches). Reused for the same head
   * commit for two minutes unless `fresh`. 400 when Sonar isn't set up or the project isn't linked.
   */
  async report(
    projectId: string,
    number: number,
    opts: { fresh?: boolean } = {},
  ): Promise<SonarReport> {
    const { link } = this.linkOf(projectId);
    const target = await this.target();
    if (!target)
      throw badRequest("Add the Sonar address and token in Settings first", "sonar_not_configured");
    const pr = await this.deps.pr(projectId, number);
    const scope: SonarScope =
      link.analysis === "branch" && pr ? { branch: pr.headBranch } : { pullRequest: number };
    const cacheKey = `${projectId}:${number}:${pr?.headSha ?? ""}:${JSON.stringify(link)}`;
    const cached = this.cache.get(cacheKey);
    const now = this.now().getTime();
    if (!opts.fresh && cached && now - cached.at < REPORT_TTL_MS) return cached.report;
    const read = await mapLimited(link.keys, PARALLEL, (k) =>
      readProject(this.fetch, target, k, scope).catch(
        (error): SonarProjectReport => ({
          key: k.key,
          path: k.path,
          gate: null,
          conditions: [],
          issues: [],
          issuesTotal: 0,
          hotspots: [],
          hotspotsTotal: 0,
          url: target.url,
          error: error instanceof SonarError ? error.message : message(error),
        }),
      ),
    );
    const projects = read
      .filter((p): p is SonarProjectReport => p !== null)
      .sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
    const report: SonarReport = {
      pullRequest: "pullRequest" in scope ? scope.pullRequest : null,
      branch: "branch" in scope ? scope.branch : null,
      fetchedAt: this.now().toISOString(),
      projects,
    };
    for (const [k, v] of this.cache) if (now - v.at >= REPORT_TTL_MS) this.cache.delete(k);
    this.cache.set(cacheKey, { at: now, report });
    return report;
  }

  /**
   * The report for a pull request whose Sonar check failed, for the agent that owns it; null when
   * Sonar isn't set up, the project isn't linked or it can't be read (the agent then gets the
   * check's link as before).
   */
  async reportForFeedback(projectId: string, number: number): Promise<SonarReport | null> {
    try {
      if (!this.deps.projects.get(projectId).sonar || !(await this.target())) return null;
      return await this.report(projectId, number, { fresh: true });
    } catch {
      return null;
    }
  }

  /**
   * What the agent that owns `pr` should read about its failed Sonar check: the failing gates,
   * issues and hotspots as text. Null when no failing check is the project's Sonar check, or
   * Sonar can't say more.
   */
  async feedbackText(pr: GithubPr): Promise<string | null> {
    let link: SonarLink | undefined;
    try {
      link = this.deps.projects.get(pr.projectId).sonar;
    } catch {
      return null;
    }
    if (!link) return null;
    const sonarFailed = pr.checks.checks.some(
      (c) =>
        c.conclusion !== null &&
        !["success", "neutral", "skipped"].includes(c.conclusion) &&
        isSonarCheck(link, c.name),
    );
    if (!sonarFailed) return null;
    const report = await this.reportForFeedback(pr.projectId, pr.number);
    return report ? sonarReportText(report) : null;
  }

  /** The Sonar project keys found in the project's repository files. */
  async detect(projectId: string): Promise<SonarDetectResponse> {
    const project = this.deps.projects.get(projectId);
    return { keys: await detectSonarKeys(this.exec, project.path) };
  }
}
