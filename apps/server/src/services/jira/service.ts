import {
  ATLASSIAN_MCP_URL,
  JIRA_TASKS_MAX,
  type JiraAccount,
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
import { badRequest, notFound } from "../errors";
import type { SecretStore } from "../secrets";
import { AtlassianMcp, type JiraMcp, JiraSignInNeeded } from "./mcp";
import { JiraOAuth } from "./oauth";
import { parseAccount, parseSearch, parseSites, SEARCH_FIELDS, siteFor } from "./parse";
import { JiraStore } from "./store";

/**
 * Jira for CodeFactory (`docs/jira-issue-source.md`): the sign-in to Atlassian's MCP server, and
 * each linked project's open tasks read into a list, every few minutes and on request. The one
 * write is `createIssue`, which a person starts from a requirements brief (§12.9) after seeing
 * what will be sent.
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
  /**
   * A read of a project's tasks succeeded: the tasks now listed and the signed-in account's id,
   * for triage from Jira (`triage-jira.ts`).
   */
  onSynced?: (projectId: string, tasks: JiraTask[], me: string | null) => void | Promise<void>;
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
  private account: JiraAccount | null = null;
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
    const none = { sites: [], error: null, account: null };
    if (this.oauth.waiting) return { state: "pending", ...none };
    if (!(await this.oauth.signedIn())) return { state: "disconnected", ...none };
    if (this.sites === null && this.error === null) await this.loadSites().catch(() => undefined);
    if (this.account === null && this.error === null) await this.loadAccount();
    const sites = this.sites ?? [];
    if (this.error) return { state: "error", sites, error: this.error, account: this.account };
    return { state: "connected", sites, error: null, account: this.account };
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
    this.account = null;
    await this.loadSites().catch(() => undefined);
    await this.loadAccount();
    void this.syncAll();
  }

  async disconnect(): Promise<void> {
    await this.mcp.close();
    await this.oauth.clear();
    this.sites = null;
    this.account = null;
    this.error = null;
  }

  /** A project's synced tasks, newest updated first. */
  tasks(projectId: string): JiraTask[] {
    return this.store.tasks(projectId);
  }

  /** The signed-in account's id, once read: the tasks assigned to it are this person's. */
  me(): string | null {
    return this.account?.accountId ?? null;
  }

  /** Whether the project's tasks were read and the last read succeeded. */
  healthy(projectId: string): boolean {
    const { syncedAt, error } = this.store.syncState(projectId);
    return syncedAt !== null && error === null;
  }

  /** Read who is signed in; a failure leaves it unknown (nothing is taken in until it's known). */
  private async loadAccount(): Promise<void> {
    try {
      this.account = parseAccount(await this.mcp.call("atlassianUserInfo", {}));
    } catch (error) {
      if (error instanceof JiraSignInNeeded) this.error = error.message;
      this.deps.log?.(`jira: reading the signed-in account failed: ${message(error)}`);
    }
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
    return {
      link,
      tasks: link ? this.store.tasks(projectId) : [],
      syncedAt,
      error,
      me: this.me(),
    };
  }

  /** Read the project's tasks now (one read at a time per project). */
  async refresh(projectId: string): Promise<JiraTasksResponse> {
    const link = this.deps.projects.get(projectId).jira;
    if (!link) throw badRequest("This project isn't linked to Jira", "jira_not_linked");
    await this.sync(projectId, link);
    return this.tasksResponse(projectId);
  }

  /** The linked site's access for a project, or a clear refusal. */
  private async siteOf(projectId: string): Promise<{ link: JiraLink; cloudId: string }> {
    const link = this.deps.projects.get(projectId).jira;
    if (!link) throw badRequest("This project isn't linked to Jira", "jira_not_linked");
    if (!(await this.oauth.signedIn())) throw new JiraSignInNeeded("Sign in to Atlassian first");
    const sites = this.sites ?? (await this.loadSites());
    const site = siteFor(sites, link.site);
    if (!site) throw new Error(`The signed-in Atlassian account can't reach ${link.site}`);
    return { link, cloudId: site.cloudId };
  }

  /** One issue of the project's site by key, done or not (a requirements brief's source). */
  async readIssue(projectId: string, key: string): Promise<JiraTask> {
    const { link, cloudId } = await this.siteOf(projectId);
    const payload = await this.mcp.call("searchJiraIssuesUsingJql", {
      cloudId,
      jql: `key = "${key.replace(/[^A-Z0-9_-]/g, "")}"`,
      fields: [...SEARCH_FIELDS],
      maxResults: 1,
    });
    const task = parseSearch(projectId, link.site, payload)?.tasks[0];
    if (!task) throw notFound(`No Jira issue ${key} on ${link.site}`, "jira_issue_not_found");
    return task;
  }

  /**
   * Create an issue in the project's linked Jira project. A person starts it from a requirements
   * brief after seeing the preview; `parentKey` puts a story under its epic.
   */
  async createIssue(
    projectId: string,
    issue: { type: string; summary: string; description: string; parentKey?: string | null },
  ): Promise<{ key: string; url: string }> {
    const { link, cloudId } = await this.siteOf(projectId);
    const payload = await this.mcp.call("createJiraIssue", {
      cloudId,
      projectKey: link.projectKey,
      issueTypeName: issue.type,
      summary: issue.summary,
      description: issue.description,
      ...(issue.parentKey ? { parent: issue.parentKey } : {}),
    });
    const key = createdKey(payload);
    if (!key) throw new Error("Jira didn't say which issue it created");
    return { key, url: `https://${link.site}/browse/${key}` };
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
      if (this.account === null) await this.loadAccount();
      await this.deps.onSynced?.(projectId, this.store.tasks(projectId), this.me());
    } catch (error) {
      if (error instanceof JiraSignInNeeded) this.error = error.message;
      this.store.mark(projectId, message(error));
      this.deps.log?.(`jira: reading ${link.projectKey} failed: ${message(error)}`);
    }
  }
}

/** The key of the issue a create returned (`{ key }`, possibly nested or as text). */
export function createdKey(payload: unknown): string | null {
  if (typeof payload === "string") return /\b([A-Z][A-Z0-9_]+-\d+)\b/.exec(payload)?.[1] ?? null;
  if (payload && typeof payload === "object") {
    const o = payload as Record<string, unknown>;
    if (typeof o.key === "string") return o.key;
    for (const v of Object.values(o)) {
      if (v && typeof v === "object") {
        const inner = createdKey(v);
        if (inner) return inner;
      }
    }
  }
  return null;
}
