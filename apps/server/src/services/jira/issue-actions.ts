import type { JiraLink, JiraTask } from "@codefactory/contracts";
import type { JiraMcp } from "./mcp";
import { descriptionText, parseTask, SEARCH_FIELDS } from "./parse";

/**
 * What an agent session may do with a Jira task through CodeFactory's own connection to Atlassian
 * (`docs/jira-issue-source.md` §6a): read it, comment on it, move its status. Only tasks of the
 * project's linked Jira project; the sign-in never leaves the server. Pure over a `JiraMcp`, so
 * each step is tested with a scripted one.
 */

/** The project's linked site, as the signed-in account reaches it. */
export interface JiraIssueContext {
  projectId: string;
  link: JiraLink;
  cloudId: string;
}

/** A task as an agent reads it: the list's fields and its latest comments. */
export interface JiraIssueDetail {
  task: JiraTask;
  comments: { author: string | null; created: string | null; text: string }[];
}

/** Comments read back to the agent, newest last. */
const COMMENTS_SHOWN = 5;
const COMMENT_MAX = 2_000;

type Json = unknown;
const isObject = (v: Json): v is Record<string, Json> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: Json): string | null => (typeof v === "string" && v.length > 0 ? v : null);

/** Refused: the task isn't one of the linked project's. */
export class JiraOutsideProject extends Error {
  constructor(key: string, projectKey: string) {
    super(`${key} isn't in the Jira project ${projectKey} that this project is linked to`);
    this.name = "JiraOutsideProject";
  }
}

/** The key, upper-cased, when it belongs to the linked project (`PAY-142` for `PAY`). */
export function keyInProject(link: Pick<JiraLink, "projectKey">, key: string): string {
  const k = key.trim().toUpperCase();
  if (!new RegExp(`^${link.projectKey}-\\d+$`).test(k)) {
    throw new JiraOutsideProject(k || key, link.projectKey);
  }
  return k;
}

/** The issue in a `getJiraIssue` answer: the object with a `key`, at the top or one level down. */
export function issueIn(payload: Json): Record<string, Json> | null {
  if (!isObject(payload)) return null;
  if (str(payload.key)) return payload;
  for (const v of Object.values(payload)) {
    if (isObject(v) && str(v.key)) return v;
  }
  return null;
}

/** The latest comments of an issue's `comment` field, newest last. */
export function parseComments(issue: Record<string, Json>): JiraIssueDetail["comments"] {
  const fields = isObject(issue.fields) ? issue.fields : issue;
  const field = fields.comment;
  const list = isObject(field) && Array.isArray(field.comments) ? field.comments : [];
  return list.slice(-COMMENTS_SHOWN).flatMap((c) => {
    if (!isObject(c)) return [];
    const text = descriptionText(c.body);
    if (!text) return [];
    const author = isObject(c.author) ? (str(c.author.displayName) ?? null) : null;
    return [{ author, created: str(c.created), text: text.slice(0, COMMENT_MAX) }];
  });
}

/** Read a task of the linked project, with its latest comments. */
export async function readIssue(
  mcp: JiraMcp,
  ctx: JiraIssueContext,
  rawKey: string,
): Promise<JiraIssueDetail> {
  const key = keyInProject(ctx.link, rawKey);
  const issue = issueIn(
    await mcp.call("getJiraIssue", {
      cloudId: ctx.cloudId,
      issueIdOrKey: key,
      fields: [...SEARCH_FIELDS, "comment"],
    }),
  );
  const task = issue ? parseTask(ctx.projectId, ctx.link.site, issue) : null;
  if (!issue || !task) throw new Error(`Couldn't read Jira's answer for ${key}`);
  // A task moved to another project answers under its new key: still refused.
  keyInProject(ctx.link, task.key);
  return { task, comments: parseComments(issue) };
}

/** Add a comment to a task of the linked project. */
export async function commentOnIssue(
  mcp: JiraMcp,
  ctx: JiraIssueContext,
  rawKey: string,
  body: string,
): Promise<{ key: string; url: string }> {
  const key = keyInProject(ctx.link, rawKey);
  // The tool keeps whichever of the two its schema lists (`argsFor`).
  await mcp.call("addOrEditJiraIssueComment", {
    cloudId: ctx.cloudId,
    issueIdOrKey: key,
    commentBody: body,
    body,
  });
  return { key, url: issueUrl(ctx.link, key) };
}

/**
 * Move a task of the linked project to the status named `to`. Jira works out the transition
 * itself (`transitionJiraIssue` with `targetStatus`) and answers with where the task landed;
 * when it can't get there, Jira's own reason is the error.
 */
export async function moveIssue(
  mcp: JiraMcp,
  ctx: JiraIssueContext,
  rawKey: string,
  to: string,
): Promise<{ key: string; url: string; status: string }> {
  const key = keyInProject(ctx.link, rawKey);
  const name = to.trim();
  const answer = await mcp.call("transitionJiraIssue", {
    cloudId: ctx.cloudId,
    issueIdOrKey: key,
    targetStatus: { name },
  });
  return { key, url: issueUrl(ctx.link, key), status: statusIn(answer) ?? name };
}

/** The status an answer says the task is in, wherever it sits. */
function statusIn(payload: Json): string | null {
  const issue = issueIn(payload) ?? payload;
  if (!isObject(issue)) return null;
  const fields = isObject(issue.fields) ? issue.fields : issue;
  return isObject(fields.status) ? str(fields.status.name) : str(fields.status);
}

function issueUrl(link: JiraLink, key: string): string {
  return `https://${link.site}/browse/${encodeURIComponent(key)}`;
}
