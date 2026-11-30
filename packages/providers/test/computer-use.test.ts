import { describe, expect, it } from "vitest";
import { ClineAdapter, CopilotAdapter, FakeProvider, getProvider } from "../src";

describe("computerUse capability", () => {
  it("is on for Claude, Copilot and Cline, and absent for the Fake provider", () => {
    for (const id of ["claude", "copilot", "cline"]) {
      expect(getProvider(id)?.capabilities().computerUse).toBe(true);
    }
    expect(new FakeProvider().capabilities().computerUse).toBeUndefined();
  });

  it("stays on for an ACP agent that can't take HTTP MCP servers", () => {
    for (const adapter of [new CopilotAdapter(), new ClineAdapter()]) {
      // What `initialize` reported for the last session (set by `onSetup`). CodeFactory's MCP
      // server reaches such an agent through the stdio bridge (#15), so its tools, the
      // computer-use ones among them, are still there.
      Object.assign(adapter, { info: { agentCapabilities: { mcpCapabilities: { http: false } } } });
      expect(adapter.capabilities()).toMatchObject({ mcp: true, computerUse: true });
    }
  });
});
