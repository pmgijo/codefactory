import { describe, expect, it } from "vitest";
import { trustedMcpTools } from "../src/claude/options";

const codefactory = {
  transport: "http" as const,
  name: "codefactory",
  url: "http://127.0.0.1:5000/mcp",
  headers: { Authorization: "Bearer cdm_x" },
  toolTimeoutSec: 600,
  trusted: true,
};

describe("MCP server injection", () => {
  it("allows every tool of trusted servers in Claude", () => {
    expect(trustedMcpTools([codefactory])).toEqual({ allowedTools: ["mcp__codefactory"] });
    expect(trustedMcpTools([{ ...codefactory, trusted: false }])).toEqual({});
  });
});
