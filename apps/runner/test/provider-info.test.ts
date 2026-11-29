import { ClaudeAdapter, ProviderRegistry } from "@codefactory/providers";
import { describe, expect, it } from "vitest";
import { reportedProviders } from "../src/provider-info";

describe("reportedProviders", () => {
  const registry = new ProviderRegistry([new ClaudeAdapter()]);

  it("keeps computerUse on a local runner", () => {
    expect(reportedProviders(registry, "local")[0]?.capabilities.computerUse).toBe(true);
  });

  it("drops computerUse on a sandboxed runner, which has no browser for it", () => {
    for (const backend of ["docker", "upstash-box"] as const) {
      const [claude] = reportedProviders(registry, backend);
      expect(claude?.capabilities).not.toHaveProperty("computerUse");
      expect(claude?.capabilities.mcp).toBe(true);
    }
  });
});
