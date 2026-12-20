import { describe, expect, it } from "vitest";
import { type AcpToolState, toolCallItem, toolText } from "../src/acp/items";

/** A failed tool call keeps the agent's reason, whatever shape its raw output takes. */

const failed = (rawOutput: unknown): AcpToolState =>
  ({ toolCallId: "t1", status: "failed", rawOutput }) as AcpToolState;

describe("ACP tool text", () => {
  it("reads the reason from an MCP result, an error object or a message", () => {
    const mcp = failed({ content: [{ type: "text", text: "jira_comment failed: 403" }] });
    expect(toolText(mcp)).toBe("jira_comment failed: 403");
    expect(toolText(failed({ error: { message: "not offered" } }))).toBe("not offered");
    expect(toolText(failed({ error: "boom" }))).toBe("boom");
    expect(toolText(failed({ message: "refused", code: "failure" }))).toBe("refused");
    expect(toolText(failed({ detailedContent: "full reason" }))).toBe("full reason");
  });

  it("shows the reason as the failed item's error, not the bare word", () => {
    const item = toolCallItem(failed({ error: { message: "not offered" } }), {
      cwd: "/w",
      mcpServers: [],
    });
    expect(item.error?.message).toBe("not offered");
    expect(toolCallItem(failed({}), { cwd: "/w", mcpServers: [] }).error?.message).toBe("Failed");
  });

  it("leaves a successful call's message field alone", () => {
    const ok = { toolCallId: "t2", status: "completed", rawOutput: { message: "x" } };
    expect(toolText(ok as AcpToolState)).toBe("");
  });
});
