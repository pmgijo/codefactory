import { describe, expect, it } from "vitest";
import {
  AcpCliAdapter,
  type AcpCliConfig,
  acpMcpServers,
  ClineAdapter,
  CopilotAdapter,
  FakeProvider,
  getProvider,
} from "../src";

describe("computerUse capability", () => {
  it("is on for Claude, Copilot and Cline, and absent for the Fake provider", () => {
    for (const id of ["claude", "copilot", "cline"]) {
      expect(getProvider(id)?.capabilities().computerUse).toBe(true);
    }
    expect(new FakeProvider().capabilities().computerUse).toBeUndefined();
  });

  it("stays on for an ACP agent without HTTP MCP: CodeFactory's server reaches it over stdio", () => {
    const factory = {
      transport: "http" as const,
      name: "codefactory",
      url: "http://127.0.0.1:4319/mcp",
      headers: { Authorization: "Bearer t" },
    };
    // The browser tools come from CodeFactory's loopback MCP proxy, which is bridged, not skipped.
    const { servers, skipped } = acpMcpServers([factory], false);
    expect(skipped).toEqual([]);
    expect(servers).toMatchObject([{ name: "codefactory", command: expect.any(String) }]);
    for (const adapter of [new CopilotAdapter(), new ClineAdapter()]) {
      // What `initialize` reported for the last session (set by `onSetup`).
      Object.assign(adapter, { info: { agentCapabilities: { mcpCapabilities: { http: false } } } });
      expect(adapter.capabilities()).toMatchObject({ mcp: true, computerUse: true });
    }
  });

  it("is off for an agent that can't take MCP servers at all", () => {
    const adapter = new AcpCliAdapter({
      ...({} as AcpCliConfig),
      id: "no-mcp",
      displayName: "No MCP",
      capabilities: { mcp: false },
    });
    Object.assign(adapter, { info: { agentCapabilities: { mcpCapabilities: { http: false } } } });
    expect(adapter.capabilities()).toMatchObject({ mcp: false, computerUse: false });
  });
});
