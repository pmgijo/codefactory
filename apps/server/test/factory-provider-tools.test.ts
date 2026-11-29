import type { ProviderInfo } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { ProviderAvailability } from "../src/services/factory/availability";
import { FactorySessions, type FactorySessionsDeps } from "../src/services/factory/sessions";
import type { RunnerPort } from "../src/services/runner-port";

/**
 * Issue #15: a factory session hands in its result through CodeFactory's MCP tools, so a provider
 * whose sessions don't get them (`capabilities.mcp: false`) is never given factory work.
 */

function sessionsWith(providers: Array<{ id: string; mcp?: boolean }>): FactorySessions {
  const runner = {
    providers: () =>
      providers.map(
        ({ id, mcp }) =>
          ({ id, displayName: id, models: [], capabilities: { mcp } }) as unknown as ProviderInfo,
      ),
    isConnected: () => true,
    request: async () => ({ statuses: [] }),
  } as unknown as RunnerPort;
  const availability = new ProviderAvailability({ runner, now: () => new Date() });
  return new FactorySessions({ runner, availability } as unknown as FactorySessionsDeps);
}

describe("factory providers without CodeFactory's tools", () => {
  it("leaves them out of factory work and says why", () => {
    const sessions = sessionsWith([
      { id: "claude", mcp: true },
      { id: "nomcp", mcp: false },
      { id: "fake", mcp: false },
    ]);
    expect(sessions.providers()).toEqual(["claude"]);
    expect(sessions.runnable("nomcp")).toMatchObject({
      runnable: false,
      message: "nomcp is unable to give its sessions CodeFactory's tools",
    });
    expect(sessions.runnable("claude").runnable).toBe(true);
  });

  it("still runs on the Fake provider when it is the only one", () => {
    expect(sessionsWith([{ id: "fake", mcp: false }]).providers()).toEqual(["fake"]);
  });
});
