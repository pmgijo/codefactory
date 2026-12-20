import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  JiraConnection,
  JiraConnectResponse,
  JiraTasksResponse,
  Project,
} from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type RunningServer, startServer } from "../src";
import type { JiraMcp } from "../src/services/jira/mcp";
import type { JiraOAuth } from "../src/services/jira/oauth";
import { removeTree } from "./support/remove-tree";

/**
 * Jira over the API (`docs/jira-issue-source.md`): the sign-in to Atlassian's MCP server (its OAuth
 * flow scripted here), the browser coming back with the sign-in's own `state`, a project linked
 * to a Jira space, and its open tasks read into the list.
 */

const TOKEN = "e".repeat(64);
let base: string;
let server: RunningServer;
let calls: { tool: string; args: Record<string, unknown> }[];
let issues: unknown[];
let userInfo: unknown;

/** Atlassian's OAuth as the SDK runs it: a page to open, then tokens for the right code. */
async function scriptedAuth(
  provider: JiraOAuth,
  opts: { serverUrl: string | URL; authorizationCode?: string },
): Promise<"AUTHORIZED" | "REDIRECT"> {
  if (opts.authorizationCode === "good-code") {
    await provider.saveTokens({ access_token: "at", token_type: "Bearer" });
    return "AUTHORIZED";
  }
  if (opts.authorizationCode) throw new Error("invalid_grant");
  const state = await provider.state();
  await provider.redirectToAuthorization(
    new URL(
      `https://auth.example.test/authorize?state=${state}&redirect_uri=${provider.redirectUrl}`,
    ),
  );
  return "REDIRECT";
}

const mcp = (oauth: JiraOAuth): JiraMcp => ({
  async call(tool, args) {
    if (!(await oauth.tokens())) throw new Error("not signed in");
    calls.push({ tool, args });
    if (tool === "atlassianUserInfo") return userInfo;
    if (tool === "getAccessibleAtlassianResources") {
      return [{ id: "cloud-1", url: "https://acme.atlassian.net", name: "Acme" }];
    }
    return { issues };
  },
  close: async () => undefined,
});

async function api<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const res = await fetch(`${server.url}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
      ...init.headers,
    },
  });
  const text = await res.text();
  return { status: res.status, body: (text.startsWith("{") ? JSON.parse(text) : text) as T };
}

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), "cf-jira-"));
  calls = [];
  userInfo = { account_id: "acc-me", name: "Ada Lovelace" };
  issues = [
    {
      key: "PAY-142",
      fields: {
        summary: "Retry failed webhooks",
        status: { name: "To Do", statusCategory: { key: "new" } },
        issuetype: { name: "Story" },
        labels: ["codefactory"],
        updated: "2026-12-01T09:00:00.000Z",
      },
    },
  ];
  server = await startServer({
    port: 0,
    dataDir: mkdtempSync(join(base, "home-")),
    token: TOKEN,
    runner: false,
    secrets: "memory",
    checkSetupOnStart: false,
    github: { sync: false },
    jira: { mcp, auth: scriptedAuth as never, intervalMs: 0 },
  });
});

afterEach(async () => {
  await server.close();
  removeTree(base);
});

function folder(): string {
  const dir = mkdtempSync(join(base, "repo-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  writeFileSync(join(dir, "README.md"), "# x\n");
  return dir;
}

describe("Jira", () => {
  it("signs in through the browser, with only the state it started", async () => {
    expect((await api<JiraConnection>("/api/jira")).body.state).toBe("disconnected");
    const { body } = await api<JiraConnectResponse>("/api/jira/connect", { method: "POST" });
    const authorize = new URL(body.authorizeUrl ?? "");
    expect(authorize.searchParams.get("redirect_uri")).toBe(`${server.url}/api/jira/callback`);
    expect((await api<JiraConnection>("/api/jira")).body.state).toBe("pending");

    // The browser comes back without the install token: the cookie is SameSite=Strict.
    const forged = await fetch(`${server.url}/api/jira/callback?code=good-code&state=forged`);
    expect(forged.status).toBe(400);
    const back = await fetch(
      `${server.url}/api/jira/callback?code=good-code&state=${authorize.searchParams.get("state")}`,
    );
    expect(back.status).toBe(200);
    expect(await back.text()).toContain("Connected to Jira");

    const status = (await api<JiraConnection>("/api/jira")).body;
    expect(status).toEqual({
      state: "connected",
      sites: [{ cloudId: "cloud-1", url: "https://acme.atlassian.net", name: "Acme" }],
      error: null,
      account: { accountId: "acc-me", name: "Ada Lovelace" },
    });
    // Signed in: nothing to open.
    expect((await api<JiraConnectResponse>("/api/jira/connect", { method: "POST" })).body).toEqual({
      authorizeUrl: null,
    });
    await api("/api/jira/disconnect", { method: "POST" });
    expect((await api<JiraConnection>("/api/jira")).body.state).toBe("disconnected");
  });

  it("gives agents in a linked, signed-in project the Jira tools, and takes them away on sign-out", async () => {
    const { body: project } = await api<{ project: Project }>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ source: { type: "local", path: folder() } }),
    });
    const id = project.project.id;
    const tools = server.services.tools;
    const jiraTools = () =>
      tools
        .list("agent", { projectId: id, sessionId: null })
        .map((t) => t.name)
        .filter((n) => n.startsWith("jira_"));
    // Not linked: the agent's tool list is as before.
    expect(jiraTools()).toEqual([]);

    await api(`/api/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ jira: { site: "acme.atlassian.net", projectKey: "PAY" } }),
    });
    expect(jiraTools()).toEqual([]);
    const { body } = await api<JiraConnectResponse>("/api/jira/connect", { method: "POST" });
    const state = new URL(body.authorizeUrl ?? "").searchParams.get("state");
    await fetch(`${server.url}/api/jira/callback?code=good-code&state=${state}`);
    await api(`/api/projects/${id}/jira/refresh`, { method: "POST" });
    expect(jiraTools()).toEqual(["jira_read_task", "jira_comment", "jira_move_task"]);

    const caller = {
      role: "agent" as const,
      sessionId: "s-1",
      projectId: id,
      caller: "mcp" as const,
      signal: new AbortController().signal,
    };
    const done = await tools.call("jira_comment", { key: "pay-142", body: "PR is up" }, caller);
    expect(done).toMatchObject({ isError: false, text: expect.stringContaining("PAY-142") });
    expect(calls.at(-1)).toEqual({
      tool: "addOrEditJiraIssueComment",
      args: {
        cloudId: "cloud-1",
        issueIdOrKey: "PAY-142",
        commentBody: "PR is up",
        body: "PR is up",
      },
    });
    const outside = await tools.call("jira_comment", { key: "OPS-1", body: "x" }, caller);
    expect(outside).toMatchObject({ isError: true, text: expect.stringContaining("PAY") });
    expect(calls.filter((c) => c.tool === "addOrEditJiraIssueComment")).toHaveLength(1);

    await api("/api/jira/disconnect", { method: "POST" });
    expect(jiraTools()).toEqual([]);
  });

  it("reads a linked project's open tasks into its list", async () => {
    const { body: project } = await api<{ project: Project }>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ source: { type: "local", path: folder() } }),
    });
    const id = project.project.id;
    // Not linked: nothing to read.
    expect((await api(`/api/projects/${id}/jira/refresh`, { method: "POST" })).status).toBe(400);
    const linked = await api<Project>(`/api/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        jira: { site: "ACME.atlassian.net", projectKey: "pay", jql: "labels = codefactory" },
      }),
    });
    expect(linked.body.jira).toEqual({
      site: "acme.atlassian.net",
      projectKey: "PAY",
      jql: "labels = codefactory",
    });

    // Not signed in yet: the read fails and says why.
    const before = await api<JiraTasksResponse>(`/api/projects/${id}/jira/refresh`, {
      method: "POST",
    });
    expect(before.body.tasks).toEqual([]);
    expect(before.body.error).toContain("Sign in to Atlassian");

    const { body } = await api<JiraConnectResponse>("/api/jira/connect", { method: "POST" });
    const state = new URL(body.authorizeUrl ?? "").searchParams.get("state");
    await fetch(`${server.url}/api/jira/callback?code=good-code&state=${state}`);

    const read = await api<JiraTasksResponse>(`/api/projects/${id}/jira/refresh`, {
      method: "POST",
    });
    expect(read.body.error).toBeNull();
    expect(read.body.me).toBe("acc-me");
    expect(read.body.syncedAt).not.toBeNull();
    expect(read.body.tasks.map((t) => [t.key, t.summary, t.statusCategory])).toEqual([
      ["PAY-142", "Retry failed webhooks", "todo"],
    ]);
    const search = calls.find((c) => c.tool === "searchJiraIssuesUsingJql");
    expect(search?.args).toMatchObject({
      cloudId: "cloud-1",
      // The compact view leaves the assignee's account id out, which "mine" matches on.
      view: "evidence",
      jql: 'project = "PAY" AND statusCategory != Done AND (labels = codefactory) ORDER BY updated DESC',
    });

    // A task that leaves the search leaves the list.
    issues = [];
    const after = await api<JiraTasksResponse>(`/api/projects/${id}/jira/refresh`, {
      method: "POST",
    });
    expect(after.body.tasks).toEqual([]);
    expect((await api<JiraTasksResponse>(`/api/projects/${id}/jira/tasks`)).body.tasks).toEqual([]);
  });

  it("reads an account inside a data wrapper and names it from a task assigned to it", async () => {
    // Atlassian's answer now: the id inside `data`, with no name.
    userInfo = { data: { accountId: "acc-me" } };
    issues = [
      {
        key: "PAY-7",
        fields: {
          summary: "Mine",
          status: { name: "To Do", statusCategory: { key: "new" } },
          assignee: { accountId: "acc-me", displayName: "Ada Lovelace" },
          labels: ["codefactory"],
        },
      },
    ];
    const { body: project } = await api<{ project: Project }>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ source: { type: "local", path: folder() } }),
    });
    const id = project.project.id;
    await api(`/api/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ jira: { site: "acme.atlassian.net", projectKey: "PAY" } }),
    });
    const { body } = await api<JiraConnectResponse>("/api/jira/connect", { method: "POST" });
    const state = new URL(body.authorizeUrl ?? "").searchParams.get("state");
    await fetch(`${server.url}/api/jira/callback?code=good-code&state=${state}`);

    const read = await api<JiraTasksResponse>(`/api/projects/${id}/jira/refresh`, {
      method: "POST",
    });
    expect(read.body.me).toBe("acc-me");
    expect((await api<JiraConnection>("/api/jira")).body.account).toEqual({
      accountId: "acc-me",
      name: "Ada Lovelace",
    });
  });
});
