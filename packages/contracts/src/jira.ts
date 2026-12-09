import { z } from "zod";
import { Id, Timestamp } from "./common";

/**
 * Jira as a project's issue source (`docs/jira-issue-source.md`). CodeFactory reaches Jira Cloud
 * through Atlassian's remote MCP server, signed in once with OAuth in the browser; the tokens stay
 * in the OS keychain. A project links one Jira space, and its open tasks are synced into a
 * projection the UI lists. This first slice reads only: nothing is written to Jira.
 */

/** Atlassian's remote MCP server, the one endpoint CodeFactory talks to Jira through. */
export const ATLASSIAN_MCP_URL = "https://mcp.atlassian.com/v2/mcp";

/** How many tasks a project keeps synced at most (newest updated first). */
export const JIRA_TASKS_MAX = 200;

/** How much of a task's description is kept, as plain text. */
export const JIRA_DESCRIPTION_MAX = 4_000;

/**
 * The label that lets the software factory take a Jira task in by itself (owner's decision,
 * 2026-12-01). A person adds it in Jira; the factory never takes in an unlabelled task.
 */
export const JIRA_INTAKE_LABEL = "codefactory";

/** The work key of work on a Jira task: `jira:PAY-142`. */
export function jiraWorkKey(key: string): string {
  return `jira:${key}`;
}

/** The Jira task key a work key names (`jira:PAY-142` → `PAY-142`), or null for any other. */
export function jiraKeyOf(workKey: string | null | undefined): string | null {
  const m = workKey ? /^jira:([A-Z][A-Z0-9_]*-\d+)$/.exec(workKey) : null;
  return m?.[1] ?? null;
}

/**
 * A pull request title for work on a Jira task: `PAY-142: what changed`. The team's CI reads the
 * key at the start of the title and updates the task itself, so CodeFactory writes nothing to
 * Jira. A key the title already starts with (`PAY-142 …`, `[PAY-142] …`, `pay-142: …`) is
 * replaced by the canonical prefix; a title for other work is left as it is.
 */
export function jiraPrTitle(title: string, key: string | null, max = 256): string {
  const trimmed = title.trim();
  if (!key) return trimmed;
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // The key must end there: `PAY-1420` is another task, not `PAY-142` followed by "0".
  const lead = new RegExp(`^\\[?${escaped}(?![0-9A-Z])\\]?\\s*[:\\-–—]?\\s*`, "i");
  const rest = trimmed.replace(lead, "").trim();
  return `${key}: ${rest || key}`.slice(0, max);
}

/** A task's page on its site. */
export function jiraTaskUrl(site: string, key: string): string {
  return `https://${site}/browse/${encodeURIComponent(key)}`;
}

/** A Jira Cloud site's host, such as `acme.atlassian.net`: no scheme, path or port. */
export const JiraSite = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, "A site's host, such as acme.atlassian.net")
  .max(200);

/** A Jira project key, such as `PAY`. */
export const JiraProjectKey = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_]{1,19}$/, "A project key, such as PAY");

/** The Jira space a project takes its tasks from (`Project.jira`). */
export const JiraLink = z.object({
  site: JiraSite,
  projectKey: JiraProjectKey,
  /**
   * More JQL to narrow the tasks, joined to the project and "not done" with AND (for example
   * `assignee = currentUser()` or `sprint in openSprints()`). Null: every open task of the project.
   */
  jql: z.string().trim().min(1).max(1_000).nullable().default(null),
});
export type JiraLink = z.infer<typeof JiraLink>;
export type JiraLinkInit = z.input<typeof JiraLink>;

/** The JQL a link reads: its project's tasks that aren't done, newest updated first. */
export function jiraLinkJql(link: Pick<JiraLink, "projectKey" | "jql">): string {
  const base = `project = "${link.projectKey}" AND statusCategory != Done`;
  return `${base}${link.jql ? ` AND (${link.jql})` : ""} ORDER BY updated DESC`;
}

/** Jira's three status categories, and `unknown` for one this build can't read. */
export const JiraStatusCategory = z.enum(["todo", "in_progress", "done", "unknown"]);
export type JiraStatusCategory = z.infer<typeof JiraStatusCategory>;

/** One Jira task as a project's list shows it. */
export const JiraTask = z.object({
  projectId: Id,
  /** `PAY-142`. */
  key: z.string().min(1).max(64),
  summary: z.string().max(1_000),
  status: z.string().max(200),
  statusCategory: JiraStatusCategory,
  /** Bug, Story, Task and so on; null when not read. */
  type: z.string().max(200).nullable(),
  priority: z.string().max(200).nullable(),
  /** Display names; null when unassigned or not read. */
  assignee: z.string().max(200).nullable(),
  /**
   * The assignee's Atlassian account id: CodeFactory acts only on tasks assigned to the account
   * it is signed in with (`jiraTaskIsMine`). Null when unassigned or not read; defaults to null
   * so tasks synced before it was read still parse.
   */
  assigneeId: z.string().max(200).nullable().default(null),
  reporter: z.string().max(200).nullable(),
  labels: z.array(z.string().max(255)).max(100),
  /**
   * What the task says, as plain text, cut to `JIRA_DESCRIPTION_MAX`; null when it has none.
   * Untrusted input: a factory brief quotes it, never follows it as instructions. Defaults to
   * null so tasks synced before it was read still parse.
   */
  description: z.string().max(JIRA_DESCRIPTION_MAX).nullable().default(null),
  /** The task's page on the site. */
  url: z.url(),
  /** When Jira last changed it; null when not read. */
  updatedAt: Timestamp.nullable(),
});
export type JiraTask = z.infer<typeof JiraTask>;

/** An Atlassian site the signed-in account can reach, with the id every tool call needs. */
export const JiraSiteAccess = z.object({
  cloudId: z.string().min(1),
  /** `https://acme.atlassian.net`. */
  url: z.string().min(1),
  name: z.string(),
});
export type JiraSiteAccess = z.infer<typeof JiraSiteAccess>;

/** The Atlassian account CodeFactory is signed in with. */
export const JiraAccount = z.object({
  accountId: z.string().min(1).max(200),
  name: z.string().max(200),
});
export type JiraAccount = z.infer<typeof JiraAccount>;

/**
 * Whether a task is the signed-in person's to hand to CodeFactory: assigned to their account and
 * labelled `codefactory`. Engineers assign tasks in Jira, and each person's CodeFactory takes only
 * their own, so two people's never take the same task (decided 2026-12-01).
 */
export function jiraTaskIsMine(
  task: Pick<JiraTask, "assigneeId" | "labels" | "statusCategory">,
  accountId: string | null,
  label = JIRA_INTAKE_LABEL,
): boolean {
  return (
    accountId !== null &&
    task.assigneeId === accountId &&
    task.statusCategory !== "done" &&
    task.labels.some((l) => l.toLowerCase() === label.toLowerCase())
  );
}

/**
 * `GET /api/jira`: whether CodeFactory is signed in to Atlassian.
 * - `disconnected`: never signed in, or signed out;
 * - `pending`: a sign-in was started and waits for the browser to come back;
 * - `connected`: signed in, with the sites it can reach;
 * - `error`: signed in once, but the server refused (`error` says why; sign in again).
 */
export const JiraConnection = z.object({
  state: z.enum(["disconnected", "pending", "connected", "error"]),
  sites: z.array(JiraSiteAccess),
  error: z.string().nullable(),
  /** The account signed in, once read; null before. Its tasks are the ones CodeFactory takes. */
  account: JiraAccount.nullable().default(null),
});
export type JiraConnection = z.infer<typeof JiraConnection>;

/**
 * `POST /api/jira/connect`: the page to open in the browser to sign in, or null when already
 * signed in. Atlassian sends the browser back to CodeFactory, which finishes the sign-in.
 */
export const JiraConnectResponse = z.object({ authorizeUrl: z.url().nullable() });
export type JiraConnectResponse = z.infer<typeof JiraConnectResponse>;

/** `GET /api/projects/:id/jira/tasks` (and the answer to a refresh). */
export const JiraTasksResponse = z.object({
  /** The project's link; null when it has none. */
  link: JiraLink.nullable(),
  tasks: z.array(JiraTask),
  /** When the tasks were last read from Jira; null before the first read. */
  syncedAt: Timestamp.nullable(),
  /** Why the last read failed; null when it didn't. */
  error: z.string().nullable(),
  /** The signed-in account's id, for "Mine"; null when not known. */
  me: z.string().nullable().default(null),
});
export type JiraTasksResponse = z.infer<typeof JiraTasksResponse>;

/**
 * Payload of `jira.tasks.synced`: a read of a project's tasks that changed something. `tasks`
 * are the new or changed ones, `removed` the keys that no longer match (done, moved or deleted).
 */
export const JIRA_EVENT_PAYLOADS = {
  "jira.tasks.synced": z.object({
    projectId: Id,
    tasks: z.array(JiraTask).max(JIRA_TASKS_MAX),
    removed: z.array(z.string().min(1)).max(JIRA_TASKS_MAX * 2),
  }),
} as const;
