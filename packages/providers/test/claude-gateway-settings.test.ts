import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GatewayConfig } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaudeGatewaySettings } from "../src/claude/gateway-settings";
import { isSideloadBlocked } from "../src/claude/project-mcp-config";

/**
 * Claude Code applies the `env` of the user's own `~/.claude/settings.json` over the environment
 * it starts with, so CodeFactory's gateway goes in as flag settings too, which rank above it.
 */
const gateway: GatewayConfig = {
  kind: "portkey",
  url: "https://gw.example.com/v1",
  apiKey: "pk-new-key",
  providerSlug: "@bedrock-prod",
};

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "cf-gw-settings-"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("the gateway as Claude Code flag settings", () => {
  it("writes the gateway's variables to a file only this user can read, removed on close", () => {
    const settings = new ClaudeGatewaySettings({
      sessionId: "s1",
      gateway,
      codefactoryHome: home,
    });
    const file = settings.file();
    expect(file).toBeDefined();
    const written = JSON.parse(readFileSync(file as string, "utf8"));
    expect(written.env).toMatchObject({
      ANTHROPIC_BASE_URL: "https://gw.example.com",
      ANTHROPIC_AUTH_TOKEN: "pk-new-key",
    });
    expect(written.env.ANTHROPIC_CUSTOM_HEADERS).toContain("x-portkey-api-key: pk-new-key");
    if (process.platform !== "win32") expect(statSync(file as string).mode & 0o077).toBe(0);
    settings.remove();
    expect(() => statSync(file as string)).toThrow();
  });

  it("writes nothing without a gateway, so such sessions start as before", () => {
    expect(new ClaudeGatewaySettings({ sessionId: "s1", codefactoryHome: home }).file()).toBe(
      undefined,
    );
  });

  it("recognises managed settings that refuse --settings", () => {
    expect(isSideloadBlocked("Error: --settings is disabled by your organization")).toBe(true);
  });
});
