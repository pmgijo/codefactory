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
 * a move named by its target status, and the tools listed only where Jira is linked and working.
 */

const ctx: JiraIssueContext = {
  projectId: "p1",
  link: { site: "acme.atlassian.net", projectKey: "PAY", jql: null },
  cloudId: "cloud-1",
};

function scripted(answers: Record<string, unknown> = {}) {
  const calls: { tool: string; args: unknown }[] = [];
  const mcp: JiraMcp = {
    async call(tool, args) {
      calls.push({ tool, args });
      const answer = answers[tool] ?? { ok: true };
      if (answer instanceof Error) throw answer;
      return answer;
    },
    close: async () => undefined,
  };
  return { mcp, calls };
}

describe("Jira tasks for agents", () => {
  it("refuses keys outside the linked project before calling Jira", async () => {
    expect(keyInProject(ctx.link, " pay-142 ")).toBe("PAY-142");
    for (const key of ["OPS-1", "PAY", "PAY-1 OR project=OPS", "XPAY-3"]) {
      expect(() => keyInProject(ctx.link, key)).toThrow(JiraOutsideProject);
    }
    const { mcp, calls } = scripted();
    await expect(commentOnIssue(mcp, ctx, "OPS-9", "hi")).rejects.toThrow(JiraOutsideProject);
    await expect(moveIssue(mcp, ctx, "OPS-9", "Done")).rejects.toThrow(JiraOutsideProject);
    expect(calls).toEqual([]);
  });

  it("reads a task with its latest comments", async () => {
    const { mcp, calls } = scripted({
      getJiraIssue: {
        issue: {
          key: "PAY-142",
          fields: {
            summary: "Retry failed webhooks",
            status: { name: "To Do", statusCategory: { key: "new" } },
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
      },
    });
    const detail = await readIssue(mcp, ctx, "pay-142");
    expect(detail.task).toMatchObject({ key: "PAY-142", status: "To Do" });
    expect(detail.comments).toEqual([
      { author: "Ada", created: "2026-12-01T09:00:00.000Z", text: "Looks good" },
    ]);
    expect(calls).toMatchObject([
      { tool: "getJiraIssue", args: { cloudId: "cloud-1", issueIdOrKey: "PAY-142" } },
    ]);
  });

  it("refuses a task that answers under another project's key", async () => {
    const { mcp } = scripted({ getJiraIssue: { key: "OPS-7", fields: { summary: "Moved" } } });
    await expect(readIssue(mcp, ctx, "PAY-142")).rejects.toThrow(JiraOutsideProject);
  });

  it("moves to the status named, reporting where Jira says the task landed", async () => {
    const { mcp, calls } = scripted({
      transitionJiraIssue: { key: "PAY-142", fields: { status: { name: "In Review" } } },
    });
    const moved = await moveIssue(mcp, ctx, "PAY-142", " in review ");
    expect(moved).toMatchObject({ key: "PAY-142", status: "In Review" });
    expect(calls).toEqual([
      {
        tool: "transitionJiraIssue",
        args: { cloudId: "cloud-1", issueIdOrKey: "PAY-142", targetStatus: { name: "in review" } },
      },
    ]);
    // Jira's own reason is the error when it can't get there.
    const refused = scripted({ transitionJiraIssue: new Error("No transition to Done") });
    await expect(moveIssue(refused.mcp, ctx, "PAY-142", "Done")).rejects.toThrow(
      "No transition to Done",
    );
  });

  it("comments with the current tool, and names what the sign-in can use when one is missing", async () => {
    const { mcp, calls } = scripted();
    await commentOnIssue(mcp, ctx, "PAY-142", "PR is up");
    expect(calls[0]?.tool).toBe("addOrEditJiraIssueComment");
    const missing = new JiraToolMissing("addOrEditJiraIssueComment", ["getJiraIssue"]);
    expect(missing.message).toContain("can use: getJiraIssue");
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
