import { describe, expect, it } from "vitest";
import { FAILOVER_PROVIDERS, ProviderFailoverData, ProviderFailoverStatus, Settings } from "../src";

describe("provider failover", () => {
  it("pairs Claude and Copilot, under the existing switch", () => {
    expect(FAILOVER_PROVIDERS).toEqual(["claude", "copilot"]);
    expect(Settings.parse({}).providers.autoSwitchOnLimit).toBe(true);
  });

  it("round-trips the status and a notice's data", () => {
    const status = {
      enabled: true,
      down: [
        {
          provider: "claude",
          reason: "limit",
          message: "API Error: 429 Budget limit exceeded",
          since: "2026-12-20T03:00:00.000Z",
          retryAt: null,
          nextCheckAt: "2026-12-20T03:01:00.000Z",
          goodChecks: 1,
        },
      ],
    };
    expect(ProviderFailoverStatus.parse(JSON.parse(JSON.stringify(status)))).toEqual(status);
    const data = {
      action: "handed_off",
      from: "claude",
      to: "copilot",
      reason: "key",
      sessionId: "s2",
    };
    expect(ProviderFailoverData.parse(data)).toEqual(data);
    expect(() =>
      ProviderFailoverStatus.parse({ ...status, down: [{ reason: "other" }] }),
    ).toThrow();
  });
});
