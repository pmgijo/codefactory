import {
  ATLASSIAN_MCP_URL,
  JIRA_TASKS_MAX,
  type JiraConnection,
  type JiraConnectResponse,
  type JiraLink,
  type JiraSiteAccess,
  type JiraTask,
  type JiraTasksResponse,
  jiraLinkJql,
  type Project,
} from "@codefactory/contracts";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { Db } from "../../db/client";
import type { EventStore } from "../../events/store";
import { badRequest } from "../errors";
import type { SecretStore } from "../secrets";
import { AtlassianMcp, type JiraMcp, JiraSignInNeeded } from "./mcp";
import { JiraOAuth } from "./oauth";
import { parseSearch, parseSites, SEARCH_FIELDS, siteFor } from "./parse";
import { JiraStore } from "./store";

/**
 * Jira for CodeFactory (`docs/jira-issue-source.md`): the sign-in to Atlassian's MCP server, and
 * each linked project's open tasks read into a list, every few minutes and on request. Read-only:
 * nothing is written to Jira.
 */

const PAGE = 50;

export interface JiraServiceDeps {
  db: Db;
  store: EventStore;
  secrets: SecretStore;
  projects: { list(): Project[]; get(id: string): Project };
  /** Where Atlassian sends the browser back: the server's `/api/jira/callback`. */
  callbackUrl: () => string;
  /** The MCP server to reach (tests point it at a fake). */
  url?: string;
  /** The connection (tests script it). */
  mcp?: (oauth: JiraOAuth) => JiraMcp;
  /** The SDK's OAuth flow (tests script it). */
  auth?: typeof auth;
  /** How often linked projects are read (default 3 minutes; 0: never by itself). */
  intervalMs?: number;
  now?: () => Date;
  log?: (message: string) => void;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class JiraService {
  readonly oauth: JiraOAuth;
  private readonly store: JiraStore;
  private readonly mcp: JiraMcp;
  private readonly url: string;
  private sites: JiraSiteAccess[] | null = null;
  private error: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = new Map<string, Promise<void>>();

  constructor(private readonly deps: JiraServiceDeps) {
    this.url = deps.url ?? ATLASSIAN_MCP_URL;
    this.oauth = new JiraOAuth(deps.secrets, deps.callbackUrl, () =>
      (deps.now?.() ?? new Date()).getTime(),
    );
    this.store = new JiraStore(deps.db, deps.store, deps.now);
    this.mcp = deps.mcp?.(this.oauth) ?? new AtlassianMcp(this.url, this.oauth);
  }

  /** Read every linked project now and then, while signed in. */
  start(): void {
    const every = this.deps.intervalMs ?? 3 * 60_000;
    if (every <= 0 || this.timer) return;
    this.timer = setInterval(() => void this.syncAll(), every);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    void this.mcp.close();
  }

  async status(): Promise<JiraConnection> {
    if (this.oauth.waiting) return { state: "pending", sites: [], error: null };
    if (!(await this.oauth.signedIn())) return { state: "disconnected", sites: [], error: null };
    if (this.sites === null && this.error === null) await this.loadSites().catch(() => undefined);
    if (this.error) return { state: "error", sites: this.sites ?? [], error: this.error };
    return { state: "connected", sites: this.sites ?? [], error: null };
  }

  /** Start the sign-in: the page to open, or null when already signed in. */
  async connect(): Promise<JiraConnectResponse> {
    if ((await this.oauth.signedIn()) && this.error === null) return { authorizeUrl: null };
    this.oauth.begin();
    const run = this.deps.auth ?? auth;
    const result = await run(this.oauth, { serverUrl: this.url }).catch((error) => {
      this.oauth.end();
      throw badRequest(
        `Couldn't start the sign-in to Atlassian: ${message(error)}`,
        "jira_unreachable",
      );
    });
    if (result === "AUTHORIZED") {
      this.oauth.end();
      this.error = null;
      return { authorizeUrl: null };
    }
    const url = this.oauth.authorizeUrl;
    if (!url) throw badRequest("Atlassian didn't give a sign-in page", "jira_unreachable");
    return { authorizeUrl: url };
  }

  /** Finish the sign-in with what the browser came back with. */
  async callback(code: string | undefined, state: string | undefined): Promise<void> {
    if (!code || !this.oauth.matches(state)) {
      throw badRequest(
        "This sign-in link isn't the one CodeFactory started, or it expired",
        "jira_state",
      );
    }
    const run = this.deps.auth ?? auth;
    try {
      await run(this.oauth, { serverUrl: this.url, authorizationCode: code });
    } finally {
      this.oauth.end();
    }
    this.error = null;
    this.sites = null;
    await this.mcp.close();
    await this.loadSites().catch(() => undefined);
    void this.syncAll();
  }

  async disconnect(): Promise<void> {
    await this.mcp.close();
    await this.oauth.clear();
    this.sites = null;
    this.error = null;
  }

  private async loadSites(): Promise<JiraSiteAccess[]> {
    try {
      this.sites = parseSites(await this.mcp.call("getAccessibleAtlassianResources", {}));
      return this.sites;
    } catch (error) {
      if (error instanceof JiraSignInNeeded) this.error = error.message;
      throw error;
    }
  }

  tasksResponse(projectId: string): JiraTasksResponse {
    const link = this.deps.projects.get(projectId).jira ?? null;
    const { syncedAt, error } = this.store.syncState(projectId);
    return { link, tasks: link ? this.store.tasks(projectId) : [], syncedAt, error };
  }

  /** Read the project's tasks now (one read at a time per project). */
  async refresh(projectId: string): Promise<JiraTasksResponse> {
    const link = this.deps.projects.get(projectId).jira;
    if (!link) throw badRequest("This project isn't linked to Jira", "jira_not_linked");
    await this.sync(projectId, link);
    return this.tasksResponse(projectId);
  }

  private async syncAll(): Promise<void> {
    if (this.oauth.waiting || !(await this.oauth.signedIn()) || this.error) return;
    for (const project of this.deps.projects.list()) {
      if (project.jira && !project.archivedAt) await this.sync(project.id, project.jira);
    }
  }

  private sync(projectId: string, link: JiraLink): Promise<void> {
    const current = this.running.get(projectId);
    if (current) return current;
    const run = this.read(projectId, link).finally(() => this.running.delete(projectId));
    this.running.set(projectId, run);
    return run;
  }

  private async read(projectId: string, link: JiraLink): Promise<void> {
    try {
      if (!(await this.oauth.signedIn())) throw new JiraSignInNeeded("Sign in to Atlassian first");
      const sites = this.sites ?? (await this.loadSites());
      const site = siteFor(sites, link.site);
      if (!site) throw new Error(`The signed-in Atlassian account can't reach ${link.site}`);
      const tasks: JiraTask[] = [];
      let next: string | null = null;
      do {
        const payload = await this.mcp.call("searchJiraIssuesUsingJql", {
          cloudId: site.cloudId,
          jql: jiraLinkJql(link),
          fields: [...SEARCH_FIELDS],
          maxResults: PAGE,
          ...(next ? { nextPageToken: next } : {}),
        });
        const page = parseSearch(projectId, link.site, payload);
        if (!page) throw new Error("Couldn't read Jira's answer to the search");
        tasks.push(...page.tasks);
        next = page.next;
      } while (next && tasks.length < JIRA_TASKS_MAX);
      this.store.record(projectId, tasks.slice(0, JIRA_TASKS_MAX));
    } catch (error) {
      if (error instanceof JiraSignInNeeded) this.error = error.message;
      this.store.mark(projectId, message(error));
      this.deps.log?.(`jira: reading ${link.projectKey} failed: ${message(error)}`);
    }
  }
}
