import { describe, expect, it } from "vitest";
import { jiraCommentTool, jiraMoveTaskTool, jiraReadTaskTool } from "../src/mcp/tools/jira";
import type { AppServices } from "../src/services/container";
import {
  commentOnIssue,
  type JiraIssueContext,
  JiraOutsideProject,
  keyInProject,
  moveIssue,
  readIssue,
} from "../src/services/jira/issue-actions";
import { type JiraMcp, JiraToolMissing } from "../src/services/jira/mcp";

/**
 * Jira for agent sessions (`docs/jira-issue-source.md` §6a): only tasks of the linked project,
 * moves picked from what Jira offers, and the tools listed only where Jira is linked and working.
 */

const ctx: JiraIssueContext = {
  projectId: "p1",
  link: { site: "acme.atlassian.net", projectKey: "PAY", jql: null },
  cloudId: "cloud-1",
};

const TRANSITIONS = {
  transitions: [
    { id: "11", name: "Start work", to: { name: "In Progress" } },
    { id: "21", name: "Review", to: { name: "In Review" } },
  ],
};

function scripted(issue: unknown = null): JiraMcp & { calls: { tool: string; args: unknown }[] } {
  const calls: { tool: string; args: unknown }[] = [];
  return {
    calls,
    async call(tool, args) {
      calls.push({ tool, args });
      if (tool === "getJiraIssue") return issue;
      if (tool === "listJiraIssueTransitions" || tool === "getTransitionsForJiraIssue") {
        return TRANSITIONS;
      }
      return { ok: true };
    },
    close: async () => undefined,
  };
}

describe("Jira tasks for agents", () => {
  it("refuses keys outside the linked project before calling Jira", async () => {
    expect(keyInProject(ctx.link, " pay-142 ")).toBe("PAY-142");
    for (const key of ["OPS-1", "PAY", "PAY-1 OR project=OPS", "XPAY-3"]) {
      expect(() => keyInProject(ctx.link, key)).toThrow(JiraOutsideProject);
    }
    const mcp = scripted();
    await expect(commentOnIssue(mcp, ctx, "OPS-9", "hi")).rejects.toThrow(JiraOutsideProject);
    await expect(moveIssue(mcp, ctx, "OPS-9", "Done")).rejects.toThrow(JiraOutsideProject);
    expect(mcp.calls).toEqual([]);
  });

  it("reads a task with its latest comments and the statuses it can move to", async () => {
    const mcp = scripted({
      issue: {
        key: "PAY-142",
        fields: {
          summary: "Retry failed webhooks",
          status: { name: "To Do", statusCategory: { key: "new" } },
          description: "Plain text",
          comment: {
            comments: [
              {
                author: { displayName: "Ada" },
                created: "2026-12-01T09:00:00.000Z",
                body: { type: "doc", content: [{ type: "text", text: "Looks good" }] },
              },
            ],
          },
        },
      },
    });
    const detail = await readIssue(mcp, ctx, "pay-142");
    expect(detail.task).toMatchObject({ key: "PAY-142", status: "To Do" });
    expect(detail.comments).toEqual([
      { author: "Ada", created: "2026-12-01T09:00:00.000Z", text: "Looks good" },
    ]);
    expect(detail.transitions.map((t) => t.to)).toEqual(["In Progress", "In Review"]);
    expect(mcp.calls[0]).toMatchObject({
      tool: "getJiraIssue",
      args: { cloudId: "cloud-1", issueIdOrKey: "PAY-142" },
    });
  });

  it("says why the moves couldn't be listed, rather than that there are none", async () => {
    const mcp = scripted({ key: "PAY-142", fields: { summary: "Retry" } });
    mcp.call = async (tool) => {
      if (tool === "getJiraIssue") return { key: "PAY-142", fields: { summary: "Retry" } };
      throw new Error("Atlassian's MCP server doesn't offer getTransitionsForJiraIssue");
    };
    const detail = await readIssue(mcp, ctx, "PAY-142");
    expect(detail.transitions).toEqual([]);
    expect(detail.transitionsError).toContain("doesn't offer getTransitionsForJiraIssue");
  });

  it("reports an answer about moves it can't read, rather than no moves", async () => {
    const mcp = scripted();
    mcp.call = async (tool) => {
      if (tool === "getJiraIssue") return { key: "PAY-142", fields: { summary: "Retry" } };
      return { result: { values: [{ id: "1" }] } };
    };
    const detail = await readIssue(mcp, ctx, "PAY-142");
    expect(detail.transitionsError).toMatch(/Couldn't read Jira's list of moves.*result/);
    await expect(moveIssue(mcp, ctx, "PAY-142", "Done")).rejects.toThrow(/Couldn't read/);
    mcp.call = async () => ({ transitions: [] });
    await expect(moveIssue(mcp, ctx, "PAY-142", "Done")).rejects.toThrow(/offers no moves/);
  });

  it("uses Atlassian's current names: moves read with the task, the renamed comment tool", async () => {
    const calls: string[] = [];
    const offered = new Set([
      "getJiraIssue",
      "listJiraIssueTransitions",
      "addOrEditJiraIssueComment",
      "transitionJiraIssue",
    ]);
    const mcp: JiraMcp = {
      async call(tool, args) {
        if (!offered.has(tool)) throw new JiraToolMissing(tool, [...offered]);
        calls.push(tool);
        if (tool === "getJiraIssue") {
          expect(args).toMatchObject({ expand: "transitions" });
          return { key: "PAY-142", fields: { summary: "Retry" }, ...TRANSITIONS };
        }
        if (tool === "listJiraIssueTransitions") return TRANSITIONS;
        return { ok: true };
      },
      close: async () => undefined,
    };
    const detail = await readIssue(mcp, ctx, "PAY-142");
    expect(detail.transitions.map((t) => t.to)).toEqual(["In Progress", "In Review"]);
    expect(detail.transitionsError).toBeNull();
    expect((await moveIssue(mcp, ctx, "PAY-142", "In Review")).transition.id).toBe("21");
    await commentOnIssue(mcp, ctx, "PAY-142", "PR is up");
    expect(calls).toEqual([
      "getJiraIssue",
      "listJiraIssueTransitions",
      "transitionJiraIssue",
      "addOrEditJiraIssueComment",
    ]);
  });

  it("names every tool tried and what the sign-in can use when none is offered", async () => {
    const mcp: JiraMcp = {
      async call(tool) {
        throw new JiraToolMissing(tool, ["getJiraIssue", "searchJiraIssuesUsingJql"]);
      },
      close: async () => undefined,
    };
    await expect(moveIssue(mcp, ctx, "PAY-142", "Done")).rejects.toThrow(
      /listJiraIssueTransitions or getTransitionsForJiraIssue.*can use: getJiraIssue, searchJiraIssuesUsingJql/,
    );
  });

  it("falls back to the earlier comment tool where only it is offered", async () => {
    const mcp: JiraMcp = {
      async call(tool) {
        if (tool !== "addCommentToJiraIssue")
          throw new JiraToolMissing(tool, ["addCommentToJiraIssue"]);
        return { ok: true };
      },
      close: async () => undefined,
    };
    await expect(commentOnIssue(mcp, ctx, "PAY-142", "hi")).resolves.toMatchObject({
      key: "PAY-142",
    });
  });

  it("refuses a task that answers under another project's key", async () => {
    const mcp = scripted({ key: "OPS-7", fields: { summary: "Moved away" } });
    await expect(readIssue(mcp, ctx, "PAY-142")).rejects.toThrow(JiraOutsideProject);
  });

  it("moves along the transition named by status or transition, else lists the offer", async () => {
    const mcp = scripted();
    const moved = await moveIssue(mcp, ctx, "PAY-142", "in review");
    expect(moved.transition.id).toBe("21");
    expect(mcp.calls.at(-1)).toEqual({
      tool: "transitionJiraIssue",
      args: { cloudId: "cloud-1", issueIdOrKey: "PAY-142", transition: { id: "21" } },
    });
    expect((await moveIssue(mcp, ctx, "PAY-142", "Start work")).transition.id).toBe("11");
    await expect(moveIssue(mcp, ctx, "PAY-142", "Done")).rejects.toThrow(
      /can move to: Start work \(→ In Progress\), Review \(→ In Review\)/,
    );
  });

  it("lists the tools only where Jira is linked and working, writes not to read-only sessions", () => {
    const services = (access: boolean, autonomy = "auto") =>
      ({
        jira: { agentAccess: () => access },
        sessions: { detail: () => ({ session: { autonomy } }) },
      }) as unknown as AppServices;
    const caller = { projectId: "p1", sessionId: "s1" };
    for (const tool of [jiraReadTaskTool, jiraCommentTool, jiraMoveTaskTool]) {
      expect(tool.isAvailable?.(services(false), caller)).toBe(false);
      expect(tool.isAvailable?.(services(true), caller)).toBe(true);
      expect(tool.isAvailable?.(services(true), { projectId: null, sessionId: "s1" })).toBe(false);
    }
    expect(jiraReadTaskTool.isAvailable?.(services(true, "read_only"), caller)).toBe(true);
    expect(jiraCommentTool.isAvailable?.(services(true, "read_only"), caller)).toBe(false);
    expect(jiraMoveTaskTool.isAvailable?.(services(true, "read_only"), caller)).toBe(false);
  });
});
