import type { JiraLink, JiraTask } from "@codefactory/contracts";
import { type JiraMcp, JiraToolMissing } from "./mcp";
import { descriptionText, parseTask, payloadKeys, SEARCH_FIELDS } from "./parse";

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

/** A task as an agent reads it: the list's fields, its latest comments and where it can move. */
export interface JiraIssueDetail {
  task: JiraTask;
  comments: { author: string | null; created: string | null; text: string }[];
  transitions: JiraTransition[];
  /** Why the moves couldn't be listed, when they couldn't: Jira's or Atlassian's own words. */
  transitionsError: string | null;
}

/** A move Jira offers from the task's current status. */
export interface JiraTransition {
  id: string;
  name: string;
  /** The status it moves to, when Jira says. */
  to: string | null;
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

/** The moves `getTransitionsForJiraIssue` lists. */
export function parseTransitions(payload: Json): JiraTransition[] {
  const list = Array.isArray(payload)
    ? payload
    : isObject(payload) && Array.isArray(payload.transitions)
      ? payload.transitions
      : isObject(payload) && isObject(payload.data) && Array.isArray(payload.data.transitions)
        ? payload.data.transitions
        : [];
  return list.flatMap((t) => {
    if (!isObject(t)) return [];
    const id = str(t.id) ?? (typeof t.id === "number" ? String(t.id) : null);
    const name = str(t.name);
    if (!id || !name) return [];
    return [{ id, name, to: isObject(t.to) ? str(t.to.name) : null }];
  });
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

/** Whether an answer plainly says there are no moves: an empty list, or one under `transitions`. */
function saysNone(payload: Json): boolean {
  if (Array.isArray(payload)) return payload.length === 0;
  if (!isObject(payload)) return false;
  const inner = isObject(payload.data) ? payload.data : payload;
  return Array.isArray(inner.transitions) && inner.transitions.length === 0;
}

/**
 * The moves Jira offers a task. An answer this build can't read is an error naming its shape
 * (keys only, never values), so it never reads as "no moves".
 */
/**
 * The first of `tools` Atlassian offers, called with `args` (each fitted to its own schema).
 * Atlassian renames tools (`addCommentToJiraIssue` became `addOrEditJiraIssueComment`), so the
 * current name comes first and the earlier one after it.
 */
async function callFirst(mcp: JiraMcp, tools: readonly string[], args: Record<string, unknown>) {
  for (const [i, tool] of tools.entries()) {
    try {
      return await mcp.call(tool, args);
    } catch (error) {
      if (!(error instanceof JiraToolMissing) || i === tools.length - 1) throw error;
    }
  }
  return null;
}

/** The moves in an answer, or null when it carries no list of moves at all. */
function movesIn(payload: Json): JiraTransition[] | null {
  const issue = issueIn(payload) ?? payload;
  return saysNone(issue) || parseTransitions(issue).length > 0 ? parseTransitions(issue) : null;
}

/**
 * The moves Jira offers a task. Read with the task itself (`expand: transitions` on
 * `getJiraIssue`, which Atlassian lists directly), else with the earlier transitions tool. An
 * answer this build can't read is an error naming its shape (keys only), never "no moves".
 */
async function transitionsOf(
  mcp: JiraMcp,
  ctx: JiraIssueContext,
  key: string,
  withIssue?: Json,
): Promise<JiraTransition[]> {
  const issue =
    withIssue ??
    (await mcp.call("getJiraIssue", {
      cloudId: ctx.cloudId,
      issueIdOrKey: key,
      fields: ["status"],
      expand: "transitions",
    }));
  const inline = movesIn(issue);
  if (inline) return inline;
  const payload = await mcp.call("getTransitionsForJiraIssue", {
    cloudId: ctx.cloudId,
    issueIdOrKey: key,
  });
  const offered = movesIn(payload);
  if (!offered) {
    const shape =
      typeof payload === "string" ? `text: ${payload.slice(0, 200)}` : payloadKeys(payload);
    throw new Error(`Couldn't read Jira's list of moves for ${key} (answer: ${shape})`);
  }
  return offered;
}

/** Read a task of the linked project, with its latest comments and the moves it offers. */
export async function readIssue(
  mcp: JiraMcp,
  ctx: JiraIssueContext,
  rawKey: string,
): Promise<JiraIssueDetail> {
  const key = keyInProject(ctx.link, rawKey);
  const payload = await mcp.call("getJiraIssue", {
    cloudId: ctx.cloudId,
    issueIdOrKey: key,
    fields: [...SEARCH_FIELDS, "comment"],
    expand: "transitions",
  });
  const issue = issueIn(payload);
  const task = issue ? parseTask(ctx.projectId, ctx.link.site, issue) : null;
  if (!issue || !task) throw new Error(`Couldn't read Jira's answer for ${key}`);
  // A task moved to another project answers under its new key: still refused.
  keyInProject(ctx.link, task.key);
  // A read still answers when the moves can't be listed, and says why rather than "none".
  let transitions: JiraTransition[] = [];
  let transitionsError: string | null = null;
  try {
    transitions = await transitionsOf(mcp, ctx, key, payload);
  } catch (error) {
    transitionsError = error instanceof Error ? error.message : String(error);
  }
  return { task, comments: parseComments(issue), transitions, transitionsError };
}

/** Add a comment to a task of the linked project. */
export async function commentOnIssue(
  mcp: JiraMcp,
  ctx: JiraIssueContext,
  rawKey: string,
  body: string,
): Promise<{ key: string; url: string }> {
  const key = keyInProject(ctx.link, rawKey);
  // Each tool takes the parameter its schema lists; the others are dropped (`argsFor`).
  await callFirst(mcp, ["addOrEditJiraIssueComment", "addCommentToJiraIssue"], {
    cloudId: ctx.cloudId,
    issueIdOrKey: key,
    commentBody: body,
    body,
  });
  return { key, url: issueUrl(ctx.link, key) };
}

/**
 * Move a task of the linked project along one of the transitions Jira offers it, named by the
 * transition or by the status it leads to (case doesn't matter). Refused, with the moves on
 * offer, when none matches.
 */
export async function moveIssue(
  mcp: JiraMcp,
  ctx: JiraIssueContext,
  rawKey: string,
  to: string,
): Promise<{ key: string; url: string; transition: JiraTransition }> {
  const key = keyInProject(ctx.link, rawKey);
  const offered = await transitionsOf(mcp, ctx, key);
  const want = to.trim().toLowerCase();
  const pick =
    offered.find((t) => t.name.toLowerCase() === want) ??
    offered.find((t) => t.to?.toLowerCase() === want);
  if (!pick) {
    const names = offered.map((t) => (t.to && t.to !== t.name ? `${t.name} (→ ${t.to})` : t.name));
    throw new Error(
      names.length > 0
        ? `${key} can't move to "${to}" from its current status. It can move to: ${names.join(", ")}`
        : `Jira offers no moves for ${key} to this account`,
    );
  }
  await mcp.call("transitionJiraIssue", {
    cloudId: ctx.cloudId,
    issueIdOrKey: key,
    transition: { id: pick.id },
  });
  return { key, url: issueUrl(ctx.link, key), transition: pick };
}

function issueUrl(link: JiraLink, key: string): string {
  return `https://${link.site}/browse/${encodeURIComponent(key)}`;
}
