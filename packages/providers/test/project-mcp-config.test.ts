import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServerConfig, SessionOptions } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildQueryOptions } from "../src/claude/options";
import {
  ClaudeProjectMcpConfig,
  isSideloadBlocked,
  projectMcpServers,
} from "../src/claude/project-mcp-config";

const TOKEN = "cdm_secret_session_token";
const codefactory: McpServerConfig = {
  transport: "http",
  name: "codefactory",
  url: "http://127.0.0.1:5000/mcp",
  headers: { Authorization: `Bearer ${TOKEN}` },
  toolTimeoutSec: 600,
  trusted: true,
};
const stdio: McpServerConfig = {
  transport: "stdio",
  name: "tool",
  command: "node",
  args: ["server.js"],
  env: { API_KEY: "key-123" },
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codefactory-project-mcp-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const read = () => JSON.parse(readFileSync(join(dir, ".mcp.json"), "utf8"));

describe("a Claude Code that refuses --mcp-config", () => {
  it("recognises the refusal", () => {
    expect(
      isSideloadBlocked(
        "--mcp-config is disabled by your organization's managed settings (disableSideloadFlags).",
      ),
    ).toBe(true);
    expect(isSideloadBlocked(undefined, "some other failure")).toBe(false);
  });

  it("keeps every secret out of the file and hands it over in the environment", () => {
    const { mcpServers, env } = projectMcpServers([codefactory, stdio]);
    const text = JSON.stringify(mcpServers);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("key-123");
    expect(mcpServers.codefactory).toMatchObject({
      headers: { Authorization: `Bearer $${"{"}CODEFACTORY_MCP_CODEFACTORY_AUTHORIZATION}` },
    });
    expect(env).toEqual({
      CODEFACTORY_MCP_CODEFACTORY_AUTHORIZATION: TOKEN,
      CODEFACTORY_MCP_TOOL_API_KEY: "key-123",
    });
  });

  it("writes the folder's .mcp.json and removes it with the session", () => {
    const config = new ClaudeProjectMcpConfig({
      sessionId: "a",
      cwd: dir,
      mcpServers: [codefactory],
    });
    config.install();
    expect(read().mcpServers.codefactory.url).toBe("http://127.0.0.1:5000/mcp");
    expect(readFileSync(join(dir, ".mcp.json"), "utf8")).not.toContain(TOKEN);
    config.remove();
    expect(existsSync(join(dir, ".mcp.json"))).toBe(false);
  });

  it("merges into a file the repository already has, and puts it back as it was", () => {
    const original = `${JSON.stringify({ mcpServers: { mine: { command: "x" } }, other: 1 })}\n`;
    writeFileSync(join(dir, ".mcp.json"), original);
    const config = new ClaudeProjectMcpConfig({
      sessionId: "a",
      cwd: dir,
      mcpServers: [codefactory],
    });
    config.install();
    expect(Object.keys(read().mcpServers)).toEqual(["mine", "codefactory"]);
    expect(read().other).toBe(1);
    config.remove();
    expect(readFileSync(join(dir, ".mcp.json"), "utf8")).toBe(original);
  });

  it("keeps the file for the sessions still using it", () => {
    const a = new ClaudeProjectMcpConfig({ sessionId: "a", cwd: dir, mcpServers: [codefactory] });
    const b = new ClaudeProjectMcpConfig({ sessionId: "b", cwd: dir, mcpServers: [stdio] });
    a.install();
    b.install();
    expect(Object.keys(read().mcpServers).sort()).toEqual(["codefactory", "tool"]);
    a.remove();
    expect(Object.keys(read().mcpServers)).toEqual(["tool"]);
    b.remove();
    expect(existsSync(join(dir, ".mcp.json"))).toBe(false);
  });

  it("starts Claude without --mcp-config and with the tokens in its environment", () => {
    const { env } = projectMcpServers([codefactory]);
    const options = buildQueryOptions({
      session: {
        sessionId: "a",
        role: "agent",
        cwd: dir,
        autonomy: "auto",
        mcpServers: [codefactory],
        additionalDirectories: [],
        planMode: false,
      } as SessionOptions,
      executable: { kind: "native", path: "/bin/claude" },
      canUseTool: async () => ({ behavior: "allow" }),
      hooks: {},
      abortController: new AbortController(),
      projectMcpEnv: env,
    });
    expect(options.extraArgs).toBeUndefined();
    expect(options.env?.CODEFACTORY_MCP_CODEFACTORY_AUTHORIZATION).toBe(TOKEN);
  });
});
