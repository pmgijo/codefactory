import { describe, expect, it } from "vitest";
import {
  GatewayConfig,
  GatewaySettings,
  RunnerCommand,
  redactAndCount,
  SessionOptions,
} from "../src";

const config = {
  kind: "portkey" as const,
  url: "https://gw.corp.example",
  apiKey: "pk-live-0123456789abcdef",
  providerSlug: "@anthropic-prod",
  model: "claude-sonnet-4-20250514",
};

const session = {
  sessionId: "s1",
  role: "agent" as const,
  cwd: "/work",
  autonomy: "auto" as const,
};

describe("gateway contracts", () => {
  it("defaults to off and round-trips", () => {
    const off = GatewaySettings.parse({});
    expect(off).toEqual({ enabled: false, kind: "portkey", url: "", providerSlug: "", model: "" });
    expect(GatewaySettings.parse(JSON.parse(JSON.stringify(off)))).toEqual(off);
    expect(GatewayConfig.parse(config)).toEqual(config);
  });

  it("needs a key and an address to be sent to an agent", () => {
    expect(GatewayConfig.safeParse({ ...config, apiKey: "" }).success).toBe(false);
    expect(GatewayConfig.safeParse({ ...config, url: "" }).success).toBe(false);
    expect(GatewayConfig.safeParse({ ...config, model: "a\nb" }).success).toBe(false);
  });

  it("rides on a session start and a utility call, and is optional on both", () => {
    expect(SessionOptions.parse(session).gateway).toBeUndefined();
    expect(SessionOptions.parse({ ...session, gateway: config }).gateway).toEqual(config);
    const oneShot = { name: "provider.oneShot", providerId: "claude", prompt: "hi" };
    expect(RunnerCommand.parse(oneShot)).not.toHaveProperty("gateway");
    expect(RunnerCommand.parse({ ...oneShot, gateway: config })).toMatchObject({ gateway: config });
  });

  it("hides the key where agents' commands and output are shown", () => {
    // The key reaches an agent as these variables; if a command or log echoes them, they are hidden.
    const echoed = [
      "ANTHROPIC_AUTH_TOKEN=pk-live-0123456789abcdef",
      "COPILOT_PROVIDER_API_KEY=pk-live-0123456789abcdef",
      "ANTHROPIC_CUSTOM_HEADERS: x-portkey-api-key: pk-live-0123456789abcdef",
    ].join("\n");
    const out = redactAndCount(echoed, { known: [config.apiKey] }).text;
    expect(out).not.toContain("pk-live-0123456789abcdef");
  });
});
