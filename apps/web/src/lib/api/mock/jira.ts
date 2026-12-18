import type { JiraConnection, JiraTask, JiraTasksResponse } from "@codefactory/contracts";
import type { JiraApi } from "../jira-api";
import { ago } from "./fixtures/helpers";
import type { MockWorld } from "./world";

/**
 * The mock client's Jira (`docs/jira-issue-source.md`): signing in succeeds at once (there is no
 * browser round trip in the mock), and a linked project lists a few made-up tasks.
 */

const SITE = { cloudId: "mock-cloud", url: "https://acme.atlassian.net", name: "Acme" };
const ME = "mock-me";

const DEMO: Array<
  Omit<JiraTask, "projectId" | "key" | "url" | "description" | "assigneeId"> & { n: number }
> = [
  {
    n: 142,
    summary: "Retry failed payment webhooks with backoff",
    status: "To Do",
    statusCategory: "todo",
    type: "Story",
    priority: "High",
    assignee: "Ada Lovelace",
    reporter: "Grace Hopper",
    labels: ["codefactory"],
    updatedAt: ago(12),
  },
  {
    n: 139,
    summary: "Refunds over the original amount are accepted",
    status: "In Progress",
    statusCategory: "in_progress",
    type: "Bug",
    priority: "Highest",
    assignee: "You",
    reporter: "Support",
    labels: ["codefactory"],
    updatedAt: ago(45),
  },
  {
    n: 131,
    summary: "Export invoices as CSV",
    status: "To Do",
    statusCategory: "todo",
    type: "Task",
    priority: "Medium",
    assignee: null,
    reporter: "Grace Hopper",
    labels: ["codefactory", "invoices"],
    updatedAt: ago(60 * 5),
  },
  {
    n: 127,
    summary: "Document the webhook signature check",
    status: "In Review",
    statusCategory: "in_progress",
    type: "Task",
    priority: "Low",
    assignee: "You",
    reporter: "Ada Lovelace",
    labels: ["docs"],
    updatedAt: ago(60 * 26),
  },
  {
    n: 118,
    summary: "Currency rounding on multi-line invoices",
    status: "Backlog",
    statusCategory: "todo",
    type: "Bug",
    priority: "Medium",
    assignee: null,
    reporter: "Support",
    labels: [],
    updatedAt: ago(60 * 24 * 4),
  },
];

/** What the demo tasks say, as Jira's rich text reads in plain text. */
const DESCRIPTIONS: Record<number, string> = {
  142: [
    "When a payment provider's webhook delivery fails (timeout or 5xx from us), we drop it. Refunds and disputes then never reach the ledger.",
    "",
    "Acceptance criteria:",
    "- Failed deliveries are retried with exponential backoff (1m, 4m, 10m, 20m, 30m)",
    "- After the last attempt the payload is kept for manual replay",
    "- Retries are idempotent: a delivery processed twice changes nothing",
  ].join("\n"),
  139: "A refund can be created for more than the original charge when the request is split across two calls. Reproduce: refund 60 then 50 on a 100 charge; both succeed.",
  131: "Finance needs a CSV export of invoices for a date range, with one row per line item.",
  // Atlassian may answer with a description as HTML.
  127: "<h2>Why</h2><p>Integrators keep asking how to <strong>verify</strong> our webhook signatures.</p><h3>Scope</h3><ul><li>The header and the hashing</li><li>A Node example</li></ul>",
};

export function mockJiraApi(world: MockWorld): JiraApi {
  let connected = false;
  const synced = new Map<string, string>();
  const status = (): JiraConnection =>
    connected
      ? { state: "connected", sites: [SITE], error: null, account: { accountId: ME, name: "You" } }
      : { state: "disconnected", sites: [], error: null, account: null };
  const tasks = (projectId: string): JiraTasksResponse => {
    const link = world.snapshot.projects.find((p) => p.id === projectId)?.jira ?? null;
    if (!link) return { link: null, tasks: [], syncedAt: null, error: null, me: null };
    if (!connected) {
      return { link, tasks: [], syncedAt: null, error: "Sign in to Atlassian first", me: null };
    }
    return {
      link,
      tasks: DEMO.map(({ n, ...t }) => ({
        ...t,
        description: DESCRIPTIONS[n] ?? null,
        // "You" is the signed-in account in the mock.
        assigneeId: t.assignee === "You" ? ME : t.assignee ? `mock-${t.assignee}` : null,
        projectId,
        key: `${link.projectKey}-${n}`,
        url: `https://${link.site}/browse/${link.projectKey}-${n}`,
      })),
      syncedAt: synced.get(projectId) ?? ago(2),
      error: null,
      me: ME,
    };
  };
  return {
    status: async () => status(),
    async connect() {
      connected = true;
      return { authorizeUrl: null };
    },
    async disconnect() {
      connected = false;
      return status();
    },
    tasks: async (id) => tasks(id),
    async refresh(id) {
      synced.set(id, new Date().toISOString());
      return tasks(id);
    },
  };
}
