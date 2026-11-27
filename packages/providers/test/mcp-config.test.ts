import { describe, expect, it } from "vitest";
import { trustedMcpTools } from "../src/claude/options";
import { mcpOverride } from "../src/codex/config";

const codefactory = {
  transport: "http" as const,
  name: "codefactory",
  url: "http://127.0.0.1:5000/mcp",
  headers: { Authorization: "Bearer cdm_x" },
  toolTimeoutSec: 600,
  trusted: true,
};

describe("MCP server injection", () => {
  it("maps CodeFactory's server to a Codex override with timeout and no approval prompts", () => {
    expect(mcpOverride(codefactory)).toEqual({
      "mcp_servers.codefactory": {
        url: codefactory.url,
        http_headers: codefactory.headers,
        tool_timeout_sec: 600,
        default_tools_approval_mode: "approve",
      },
    });
    expect(mcpOverride({ ...codefactory, trusted: undefined, toolTimeoutSec: undefined })).toEqual({
      "mcp_servers.codefactory": { url: codefactory.url, http_headers: codefactory.headers },
    });
  });

  it("allows every tool of trusted servers in Claude", () => {
    expect(trustedMcpTools([codefactory])).toEqual({ allowedTools: ["mcp__codefactory"] });
    expect(trustedMcpTools([{ ...codefactory, trusted: false }])).toEqual({});
  });
});
