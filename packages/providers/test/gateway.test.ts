import type { GatewayConfig } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { claudeEnv } from "../src/claude/options";
import { claudeGatewayEnv, gatewayRoot } from "../src/util/gateway";

const base: GatewayConfig = {
  kind: "portkey",
  url: "https://api.portkey.ai",
  apiKey: "pk-secret-123",
};

describe("gateway addresses", () => {
  it("accepts the address with or without a trailing slash or /v1", () => {
    for (const url of [
      "https://gw.corp.example",
      "https://gw.corp.example/",
      "https://gw.corp.example/v1",
      "https://gw.corp.example/v1/",
      "  https://gw.corp.example  ",
    ]) {
      expect(gatewayRoot(url)).toBe("https://gw.corp.example");
    }
    // A path the company's gateway really lives under is kept.
    expect(gatewayRoot("https://corp.example/portkey/v1")).toBe("https://corp.example/portkey");
  });
});

describe("Claude Code through Portkey", () => {
  it("sets Anthropic's variables with Portkey's headers, and no /v1", () => {
    const env = claudeGatewayEnv({ ...base, url: "https://api.portkey.ai/v1" });
    expect(env).toEqual({
      ANTHROPIC_BASE_URL: "https://api.portkey.ai",
      ANTHROPIC_AUTH_TOKEN: "pk-secret-123",
      ANTHROPIC_CUSTOM_HEADERS: "x-portkey-api-key: pk-secret-123",
    });
  });

  it("adds the provider slug header and the model when they are set", () => {
    const env = claudeGatewayEnv({
      ...base,
      providerSlug: "@anthropic-prod",
      model: "claude-sonnet-4-20250514",
    });
    expect(env.ANTHROPIC_CUSTOM_HEADERS).toBe(
      "x-portkey-api-key: pk-secret-123\nx-portkey-provider: @anthropic-prod",
    );
    expect(env.ANTHROPIC_MODEL).toBe("claude-sonnet-4-20250514");
  });

  it("refuses a value with a line break, which could add headers of its own", () => {
    expect(() => claudeGatewayEnv({ ...base, providerSlug: "@a\nx-evil: 1" })).toThrow(
      /single line/,
    );
    expect(() => claudeGatewayEnv({ ...base, apiKey: "k\r\nx-evil: 1" })).toThrow(/single line/);
  });

  it("wins over the user's own variables, and changes nothing without a gateway", () => {
    process.env.ANTHROPIC_BASE_URL = "https://api.anthropic.com";
    process.env.ANTHROPIC_AUTH_TOKEN = "user-own";
    try {
      const without = claudeEnv(undefined);
      expect(without.ANTHROPIC_BASE_URL).toBe("https://api.anthropic.com");
      expect(without.ANTHROPIC_AUTH_TOKEN).toBe("user-own");
      const withGateway = claudeEnv(undefined, base);
      expect(withGateway.ANTHROPIC_BASE_URL).toBe("https://api.portkey.ai");
      expect(withGateway.ANTHROPIC_AUTH_TOKEN).toBe("pk-secret-123");
    } finally {
      delete process.env.ANTHROPIC_BASE_URL;
      delete process.env.ANTHROPIC_AUTH_TOKEN;
    }
  });
});

describe("a sandbox session's gateway from Claude Code's settings", () => {
  it("passes the user's own Claude Code variables as they are", () => {
    const claudeEnv = {
      ANTHROPIC_BASE_URL: "https://gateway.example.com/v1",
      ANTHROPIC_CUSTOM_HEADERS: "x-portkey-api-key: k\nx-portkey-provider: @bedrock-prod",
      CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1",
    };
    expect(
      claudeGatewayEnv({
        kind: "portkey",
        url: claudeEnv.ANTHROPIC_BASE_URL,
        apiKey: "k",
        claudeEnv,
      }),
    ).toEqual(claudeEnv);
  });
});
