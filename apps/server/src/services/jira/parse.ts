import {
  JIRA_DESCRIPTION_MAX,
  JIRA_TASKS_MAX,
  type JiraAccount,
  type JiraSiteAccess,
  type JiraStatusCategory,
  type JiraTask,
} from "@codefactory/contracts";
import { htmlToText } from "../requirements/text";

/**
 * Reading what Atlassian's MCP server answers (`docs/jira-issue-source.md`). Its tool results are
 * text the server doesn't document, so these read Jira's own REST shapes (a search's `issues`,
 * an issue's `fields`, a site's `id` and `url`) wherever they sit in the answer, and leave out
 * anything they can't read rather than guess. Pure, so each shape is tested.
 */

/** The fields a search asks for. */
export const SEARCH_FIELDS = [
  "summary",
  "status",
  "issuetype",
  "priority",
  "assignee",
  "reporter",
  "labels",
  "updated",
  "description",
] as const;

type Json = unknown;
const isObject = (v: Json): v is Record<string, Json> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: Json): string | null => (typeof v === "string" && v.length > 0 ? v : null);

/** A tool result's payload: its structured content, else its text parsed as JSON, else the text. */
export function toolPayload(result: Record<string, unknown>): Json {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const parts = Array.isArray(result.content) ? result.content : [];
  const text = parts
    .map((p) => (isObject(p) && p.type === "text" && typeof p.text === "string" ? p.text : ""))
    .join("")
    .trim();
  if (!text) return null;
  try {
    return JSON.parse(text) as Json;
  } catch {
    return text;
  }
}

/** The first array found under one of `keys`, at the top or one level down. */
function arrayUnder(v: Json, keys: readonly string[]): Json[] | null {
  if (Array.isArray(v)) return v;
  if (!isObject(v)) return null;
  for (const key of keys) {
    const found = v[key];
    if (Array.isArray(found)) return found;
    if (isObject(found)) {
      const inner = arrayUnder(found, keys);
      if (inner) return inner;
    }
  }
  return null;
}

/** The sites `getAccessibleAtlassianResources` lists. */
export function parseSites(payload: Json): JiraSiteAccess[] {
  const list = arrayUnder(payload, ["resources", "sites", "data"]) ?? [];
  return list.flatMap((s) => {
    if (!isObject(s)) return [];
    const cloudId = str(s.id) ?? str(s.cloudId);
    const url = str(s.url);
    if (!cloudId || !url) return [];
    return [{ cloudId, url, name: str(s.name) ?? url }];
  });
}

/** The site among `sites` whose host is `host` (`acme.atlassian.net`). */
export function siteFor(sites: readonly JiraSiteAccess[], host: string): JiraSiteAccess | null {
  const want = host.toLowerCase();
  return (
    sites.find((s) => {
      try {
        return new URL(s.url).host.toLowerCase() === want;
      } catch {
        return s.url.toLowerCase().includes(want);
      }
    }) ?? null
  );
}

const CATEGORY: Record<string, JiraStatusCategory> = {
  new: "todo",
  "to do": "todo",
  indeterminate: "in_progress",
  "in progress": "in_progress",
  done: "done",
};

function category(status: Json): JiraStatusCategory {
  const cat = isObject(status) ? status.statusCategory : null;
  const key = isObject(cat) ? (str(cat.key) ?? str(cat.name)) : null;
  return (key && CATEGORY[key.toLowerCase()]) || "unknown";
}

/** A person's display name, from a Jira user object or a plain string. */
function person(v: Json): string | null {
  if (typeof v === "string") return str(v);
  return isObject(v) ? (str(v.displayName) ?? str(v.emailAddress) ?? str(v.name)) : null;
}

const named = (v: Json): string | null => (isObject(v) ? str(v.name) : str(v));

function timestamp(v: Json): string | null {
  const s = str(v);
  if (!s) return null;
  const at = Date.parse(s);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/** Block nodes of Jira's rich text that end a line. */
const BLOCKS = new Set(["paragraph", "heading", "listItem", "codeBlock", "blockquote", "rule"]);

/**
 * A description as plain text: Jira Cloud sends rich text (a document of nodes with `text`
 * leaves), older answers a string. Cut to `JIRA_DESCRIPTION_MAX`; null when it says nothing.
 */
export function descriptionText(v: Json): string | null {
  if (typeof v === "string") return v.trim().slice(0, JIRA_DESCRIPTION_MAX) || null;
  const out: string[] = [];
  const walk = (node: Json) => {
    if (!isObject(node)) return;
    if (node.type === "text" && typeof node.text === "string") out.push(node.text);
    if (node.type === "hardBreak") out.push("\n");
    if (node.type === "listItem") out.push("- ");
    if (Array.isArray(node.content)) for (const child of node.content) walk(child);
    if (typeof node.type === "string" && BLOCKS.has(node.type)) out.push("\n");
  };
  walk(v);
  const text = out
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text ? text.slice(0, JIRA_DESCRIPTION_MAX) : null;
}

/** One issue of a search answer as a task, or null when it has no key. */
export function parseTask(projectId: string, site: string, issue: Json): JiraTask | null {
  if (!isObject(issue)) return null;
  const key = str(issue.key);
  if (!key) return null;
  const f = isObject(issue.fields) ? issue.fields : issue;
  const labels = Array.isArray(f.labels)
    ? f.labels.filter((l): l is string => typeof l === "string")
    : [];
  return {
    projectId,
    key,
    summary: (str(f.summary) ?? "").slice(0, 1_000),
    status: named(f.status) ?? "Unknown",
    statusCategory: category(f.status),
    type: named(f.issuetype) ?? named(f.issueType),
    priority: named(f.priority),
    assignee: person(f.assignee),
    assigneeId: isObject(f.assignee)
      ? (str(f.assignee.accountId) ?? str(f.assignee.account_id))
      : null,
    reporter: person(f.reporter),
    labels: labels.slice(0, 100),
    description: descriptionText(f.description),
    url: `https://${site}/browse/${encodeURIComponent(key)}`,
    updatedAt: timestamp(f.updated),
  };
}

/** A page of `searchJiraIssuesUsingJql`: its tasks and the token for the next page, if any. */
export function parseSearch(
  projectId: string,
  site: string,
  payload: Json,
): { tasks: JiraTask[]; next: string | null } | null {
  const issues = arrayUnder(payload, ["issues", "nodes", "results", "data"]);
  if (!issues) return null;
  const tasks = issues.flatMap((i) => parseTask(projectId, site, i) ?? []).slice(0, JIRA_TASKS_MAX);
  const last = isObject(payload) && payload.isLast === true;
  const next = !last && isObject(payload) ? str(payload.nextPageToken) : null;
  return { tasks, next };
}

/**
 * The arguments a tool takes, from what CodeFactory would send: only the properties its input
 * schema lists (all of them when it lists none), and a list sent as text where the schema wants
 * a string.
 */
export function argsFor(
  schema: { properties?: Record<string, unknown> } | undefined,
  wanted: Record<string, unknown>,
): Record<string, unknown> {
  const props = schema?.properties;
  if (!props || Object.keys(props).length === 0) return wanted;
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(wanted)) {
    if (value === undefined || !(name in props)) continue;
    const spec = props[name];
    const wantsString = isObject(spec) && spec.type === "string";
    out[name] = Array.isArray(value) && wantsString ? value.join(",") : value;
  }
  return out;
}

/**
 * The signed-in account `atlassianUserInfo` answers with, wherever its id sits: at the top, under
 * `user`, or inside a `data` wrapper (`{ data: { accountId } }`, as the server answers now). With
 * no name in the answer, the name is the account id until one is known.
 */
export function parseAccount(payload: Json): JiraAccount | null {
  const levels = isObject(payload) ? [payload, payload.data] : [];
  for (const level of levels) {
    const v = isObject(level) && isObject(level.user) ? level.user : level;
    if (!isObject(v)) continue;
    const accountId = str(v.account_id) ?? str(v.accountId) ?? str(v.id);
    if (!accountId) continue;
    return { accountId, name: str(v.name) ?? str(v.displayName) ?? str(v.email) ?? accountId };
  }
  return null;
}

/**
 * The keys of an answer, and of a `data` or `user` object inside it, for a log line about an
 * answer CodeFactory couldn't read. Names only, never values.
 */
export function payloadKeys(payload: Json): string {
  if (!isObject(payload)) return Array.isArray(payload) ? "a list" : typeof payload;
  return Object.entries(payload)
    .map(([key, value]) =>
      (key === "data" || key === "user") && isObject(value)
        ? `${key}{${Object.keys(value).join(",")}}`
        : key,
    )
    .join(",")
    .slice(0, 300);
}

/**
 * A Confluence page `getConfluencePage` answers with, wherever its parts sit: the title at the
 * top or under `data`, the body as Markdown text, or as storage or view HTML.
 */
export function confluencePage(payload: Json): { title: string; text: string } {
  const root = isObject(payload) && isObject(payload.data) ? payload.data : payload;
  if (typeof root === "string") return { title: "Confluence page", text: root.trim() };
  if (!isObject(root)) return { title: "Confluence page", text: "" };
  const title = str(root.title) ?? "Confluence page";
  const body = root.body;
  const html = (v: Json) => (typeof v === "string" ? htmlToText(v).text : "");
  let text = "";
  if (typeof body === "string") text = body.includes("<") ? html(body) : body;
  else if (isObject(body)) {
    const pick = (k: string) => {
      const part = body[k];
      return isObject(part) && typeof part.value === "string" ? part.value : null;
    };
    const md = pick("markdown") ?? (typeof body.value === "string" ? body.value : null);
    text = md ?? html(pick("storage") ?? pick("view") ?? pick("export_view") ?? "");
  }
  return { title: title.slice(0, 300), text: text.trim() };
}
