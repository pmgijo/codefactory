import type { JiraTask } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import {
  argsFor,
  descriptionText,
  parseAccount,
  parseSearch,
  parseSites,
  payloadKeys,
  siteFor,
  toolPayload,
} from "../src/services/jira/parse";
import { diffTasks } from "../src/services/jira/store";

/**
 * Reading Atlassian's MCP answers (`docs/jira-issue-source.md`): the tool results aren't
 * documented, so Jira's own REST shapes are read wherever they sit, and nothing is guessed.
 */

const issue = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  fields: {
    summary: `Task ${key}`,
    status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
    issuetype: { name: "Bug" },
    priority: { name: "High" },
    assignee: { displayName: "Ada Lovelace" },
    reporter: { displayName: "Grace Hopper", emailAddress: "g@example.com" },
    labels: ["codefactory", 3],
    updated: "2026-12-01T09:30:00.000+0100",
    ...over,
  },
});

describe("Atlassian's answers", () => {
  it("reads a tool result as structured content, JSON text or plain text", () => {
    expect(toolPayload({ structuredContent: { a: 1 }, content: [] })).toEqual({ a: 1 });
    expect(toolPayload({ content: [{ type: "text", text: '{"issues":[]}' }] })).toEqual({
      issues: [],
    });
    expect(toolPayload({ content: [{ type: "text", text: "No access" }] })).toBe("No access");
    expect(toolPayload({ content: [] })).toBeNull();
  });

  it("finds the signed-in account at the top, under user, or inside a data wrapper", () => {
    const ada = { accountId: "acc-1", name: "Ada" };
    expect(parseAccount({ account_id: "acc-1", name: "Ada" })).toEqual(ada);
    expect(parseAccount({ user: { accountId: "acc-1", displayName: "Ada" } })).toEqual(ada);
    expect(parseAccount({ data: { accountId: "acc-1", name: "Ada" } })).toEqual(ada);
    expect(parseAccount({ data: { user: { account_id: "acc-1", name: "Ada" } } })).toEqual(ada);
    // The id at the top wins over an unrelated data object.
    expect(parseAccount({ accountId: "acc-1", name: "Ada", data: { other: 1 } })).toEqual(ada);
    // No name in the answer: the id stands in until one is known.
    expect(parseAccount({ data: { accountId: "acc-1" } })).toEqual({
      accountId: "acc-1",
      name: "acc-1",
    });
    expect(parseAccount({ data: { nothing: "here" } })).toBeNull();
    expect(parseAccount("No access")).toBeNull();
  });

  it("names an unreadable answer's keys, never its values", () => {
    expect(payloadKeys({ data: { profile: "secret" }, ok: true })).toBe("data{profile},ok");
    expect(payloadKeys("text")).toBe("string");
    expect(payloadKeys([1])).toBe("a list");
  });

  it("finds the sites and the one a link names", () => {
    const sites = parseSites([
      { id: "c-1", url: "https://acme.atlassian.net", name: "Acme" },
      { id: "c-2", url: "https://other.atlassian.net" },
      { url: "https://no-id.atlassian.net" },
    ]);
    expect(sites).toEqual([
      { cloudId: "c-1", url: "https://acme.atlassian.net", name: "Acme" },
      { cloudId: "c-2", url: "https://other.atlassian.net", name: "https://other.atlassian.net" },
    ]);
    expect(siteFor(sites, "ACME.atlassian.net")?.cloudId).toBe("c-1");
    expect(siteFor(sites, "missing.atlassian.net")).toBeNull();
    expect(parseSites({ resources: [{ id: "c-3", url: "https://x.atlassian.net" }] })).toHaveLength(
      1,
    );
  });

  it("reads a search page as tasks, with the next page's token", () => {
    const page = parseSearch("p1", "acme.atlassian.net", {
      issues: [
        issue("PAY-142"),
        { fields: {} },
        issue("PAY-7", {
          status: { name: "To Do", statusCategory: { key: "new" } },
          assignee: null,
        }),
      ],
      nextPageToken: "tok",
    });
    expect(page?.next).toBe("tok");
    expect(page?.tasks).toEqual([
      {
        projectId: "p1",
        key: "PAY-142",
        summary: "Task PAY-142",
        status: "In Progress",
        statusCategory: "in_progress",
        type: "Bug",
        priority: "High",
        assignee: "Ada Lovelace",
        assigneeId: null,
        reporter: "Grace Hopper",
        labels: ["codefactory"],
        description: null,
        url: "https://acme.atlassian.net/browse/PAY-142",
        updatedAt: "2026-12-01T08:30:00.000Z",
      },
      expect.objectContaining({ key: "PAY-7", statusCategory: "todo", assignee: null }),
    ]);
    expect(
      parseSearch("p1", "a.b", { issues: [], isLast: true, nextPageToken: "x" })?.next,
    ).toBeNull();
    expect(parseSearch("p1", "a.b", "Not a search")).toBeNull();
  });

  it("fits the arguments to a tool's input schema", () => {
    const wanted = { cloudId: "c", jql: "project = PAY", fields: ["summary", "status"], extra: 1 };
    expect(
      argsFor({ properties: { cloudId: {}, jql: {}, fields: { type: "string" } } }, wanted),
    ).toEqual({ cloudId: "c", jql: "project = PAY", fields: "summary,status" });
    expect(argsFor({ properties: { fields: { type: "array" } } }, wanted)).toEqual({
      fields: ["summary", "status"],
    });
    expect(argsFor(undefined, wanted)).toEqual(wanted);
  });
});

describe("a task's description", () => {
  it("reads Jira's rich text as plain text, and a string as it is", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Webhooks are " },
            { type: "text", text: "never retried." },
          ],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "back off" }] }],
            },
            {
              type: "listItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "give up after 5" }] },
              ],
            },
          ],
        },
      ],
    };
    expect(descriptionText(doc)).toBe(
      "Webhooks are never retried.\n- back off\n\n- give up after 5",
    );
    expect(descriptionText("  plain  ")).toBe("plain");
    expect(descriptionText({ type: "doc", content: [] })).toBeNull();
    expect(descriptionText(null)).toBeNull();
    expect(descriptionText("x".repeat(9_000))?.length).toBe(4_000);
  });
});

describe("a read against the stored list", () => {
  const task = (key: string, summary = key): JiraTask => ({
    projectId: "p1",
    key,
    summary,
    status: "To Do",
    statusCategory: "todo",
    type: null,
    priority: null,
    assignee: null,
    assigneeId: null,
    reporter: null,
    labels: [],
    description: null,
    url: `https://a.atlassian.net/browse/${key}`,
    updatedAt: null,
  });

  it("keeps only new or changed tasks, and the keys that left", () => {
    const stored = [task("A-1"), task("A-2"), task("A-3")];
    const read = [task("A-1"), task("A-2", "renamed"), task("A-4")];
    expect(diffTasks(stored, read)).toEqual({
      tasks: [task("A-2", "renamed"), task("A-4")],
      removed: ["A-3"],
    });
    expect(diffTasks(read, read)).toEqual({ tasks: [], removed: [] });
  });
});
