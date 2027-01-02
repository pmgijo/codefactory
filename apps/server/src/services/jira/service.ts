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
import { badRequest } from "../errors";
import type { SecretStore } from "../secrets";
import {
  commentOnIssue,
  type JiraIssueContext,
  type JiraIssueDetail,
  moveIssue,
  readIssue,
} from "./issue-actions";
import { AtlassianMcp, type JiraMcp, JiraSignInNeeded } from "./mcp";
import { JiraOAuth } from "./oauth";
import {
  confluencePage,
  parseAccount,
  parseSearch,
  parseSites,
  payloadKeys,
  SEARCH_FIELDS,
  siteFor,
} from "./parse";
import { JiraStore } from "./store";

/**
 * Jira for CodeFactory (`docs/jira-issue-source.md`): the sign-in to Atlassian's MCP server, and
 * each linked project's open tasks read into a list, every few minutes and on request. It writes
 * through `createIssue`, which a person starts from a requirements brief (§12.9) after seeing
 * what will be sent, and through the agent tools' comment and move (`issue-actions.ts`).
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
  private loggedUnreadableAccount = false;
  private error: string | null = null;
  /** Signed out in this run: agents lose the Jira tools until the next sign-in. */
  private signedOut = false;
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
      this.signedOut = false;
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
    this.signedOut = false;
    this.sites = null;
    await this.mcp.close();
    this.account = null;
    this.loggedUnreadableAccount = false;
    await this.loadSites().catch(() => undefined);
    await this.loadAccount();
    void this.syncAll();
  }

  async disconnect(): Promise<void> {
    await this.mcp.close();
    await this.oauth.clear();
    this.signedOut = true;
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
      const payload = await this.mcp.call("atlassianUserInfo", {});
      this.account = parseAccount(payload);
      if (this.account === null && !this.loggedUnreadableAccount) {
        // Said once: status() asks again on every call while the account is unknown.
        this.loggedUnreadableAccount = true;
        this.deps.log?.(
          `jira: Atlassian answered with no account id CodeFactory can read (keys: ${payloadKeys(payload)}); Jira intake waits until it's known`,
        );
      }
    } catch (error) {
      if (error instanceof JiraSignInNeeded) this.error = error.message;
      this.deps.log?.(`jira: reading the signed-in account failed: ${message(error)}`);
    }
  }

  /**
   * Atlassian's answer may carry no name (the account id stands in, `parseAccount`): take it from
   * a task assigned to the account instead, which names its assignee.
   */
  private nameFromTasks(tasks: JiraTask[]): void {
    const account = this.account;
    if (!account || account.name !== account.accountId) return;
    const name = tasks.find((t) => t.assigneeId === account.accountId && t.assignee)?.assignee;
    if (name) this.account = { ...account, name: name.slice(0, 200) };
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

  /**
   * A Confluence page by its link, through the same Atlassian sign-in and MCP server as Jira
   * (`getConfluencePage`), as a source: its title and its text.
   */
  async readConfluencePage(link: string): Promise<{ title: string; text: string }> {
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      throw badRequest("That isn't a Confluence link", "confluence_link");
    }
    const pageId =
      /\/pages\/(\d+)/.exec(url.pathname)?.[1] ?? url.searchParams.get("pageId") ?? null;
    if (url.protocol !== "https:" || !pageId) {
      throw badRequest(
        "Use a Confluence page's link, with /pages/<number>/ in it",
        "confluence_link",
      );
    }
    if (!(await this.oauth.signedIn())) {
      throw badRequest("Sign in to Atlassian first (Settings, Jira)", "confluence_signin");
    }
    const sites = this.sites ?? (await this.loadSites());
    const site = siteFor(sites, url.host);
    if (!site) {
      throw badRequest(
        `The signed-in Atlassian account can't reach ${url.host}`,
        "confluence_site",
      );
    }
    const payload = await this.mcp.call("getConfluencePage", {
      cloudId: site.cloudId,
      pageId,
      contentFormat: "markdown",
    });
    const page = confluencePage(payload);
    if (!page.text)
      throw badRequest("That Confluence page has no text to read", "confluence_empty");
    return page;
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

  /**
   * Whether agent sessions in the project get the Jira tools (`issue-actions.ts`): the project is
   * linked to Jira and its last read worked, so the sign-in is good. Unlinking or signing out turns
   * them off.
   */
  agentAccess(projectId: string): boolean {
    try {
      if (this.signedOut || this.error !== null) return false;
      return Boolean(this.deps.projects.get(projectId).jira) && this.healthy(projectId);
    } catch {
      return false;
    }
  }

  /** Read a task of the project's linked Jira project, for an agent. */
  readIssue(projectId: string, key: string): Promise<JiraIssueDetail> {
    return this.forAgent(projectId, (ctx) => readIssue(this.mcp, ctx, key));
  }

  /** Comment on a task of the project's linked Jira project, for an agent. */
  commentOnIssue(projectId: string, key: string, body: string) {
    return this.forAgent(projectId, (ctx) => commentOnIssue(this.mcp, ctx, key, body));
  }

  /** Move a task of the project's linked Jira project, for an agent; the list reads it again. */
  moveIssue(projectId: string, key: string, to: string) {
    return this.forAgent(projectId, async (ctx) => {
      const moved = await moveIssue(this.mcp, ctx, key, to);
      void this.sync(projectId, ctx.link);
      return moved;
    });
  }

  private async forAgent<T>(projectId: string, run: (ctx: JiraIssueContext) => Promise<T>) {
    try {
      const { link, cloudId } = await this.siteOf(projectId);
      return await run({ projectId, link, cloudId });
    } catch (error) {
      if (error instanceof JiraSignInNeeded) this.error = error.message;
      throw error;
    }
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
          // The default compact view returns an assignee as only `{ displayName }`, with no
          // account id, so "assigned to me" would never match. `evidence` keeps the account id.
          // (Dropped by `argsFor` if the server's tool doesn't list `view`.)
          view: "evidence",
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
      this.nameFromTasks(tasks);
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
