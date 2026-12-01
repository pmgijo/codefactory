import { JiraConnection, JiraConnectResponse, JiraTasksResponse } from "@codefactory/contracts";
import type { Fetcher } from "./http";

/**
 * Jira (`docs/jira-issue-source.md`): the sign-in to Atlassian's MCP server, and a linked
 * project's open tasks. A project is linked through `updateProject({ jira })`.
 */
export interface JiraApi {
  /** Whether CodeFactory is signed in to Atlassian, and the sites it can reach. */
  status(): Promise<JiraConnection>;
  /** Start the sign-in: the page to open in the browser, or null when already signed in. */
  connect(): Promise<JiraConnectResponse>;
  /** Sign out: the tokens are forgotten. */
  disconnect(): Promise<JiraConnection>;
  /** A project's synced tasks, its link and when they were last read. */
  tasks(projectId: string): Promise<JiraTasksResponse>;
  /** Read the project's tasks from Jira now. 400 `jira_not_linked`. */
  refresh(projectId: string): Promise<JiraTasksResponse>;
}

const enc = encodeURIComponent;

export function httpJiraApi(http: Fetcher): JiraApi {
  const { get, post } = http;
  const status = (v: unknown) => JiraConnection.parse(v);
  const tasks = (v: unknown) => JiraTasksResponse.parse(v);
  return {
    status: () => get("/jira", status),
    connect: () => post("/jira/connect", {}, (v) => JiraConnectResponse.parse(v)),
    disconnect: () => post("/jira/disconnect", {}, status),
    tasks: (id) => get(`/projects/${enc(id)}/jira/tasks`, tasks),
    refresh: (id) => post(`/projects/${enc(id)}/jira/refresh`, {}, tasks),
  };
}
