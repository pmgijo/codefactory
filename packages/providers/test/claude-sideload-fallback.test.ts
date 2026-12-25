import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Options, Query } from "@anthropic-ai/claude-agent-sdk";
import type { McpServerConfig, SessionOptions } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetSideloadFallback, sideloadFallbackOn } from "../src/claude/project-mcp-config";
import { ClaudeSession } from "../src/claude/session";

const TOKEN = "cdm_secret_session_token";
const codefactory: McpServerConfig = {
  transport: "http",
  name: "codefactory",
  url: "http://127.0.0.1:5000/mcp",
  headers: { Authorization: `Bearer ${TOKEN}` },
  trusted: true,
};
const REFUSAL =
  "--mcp-config is disabled by your organization's managed settings (disableSideloadFlags).";

interface Call {
  options: Options;
  prompts: AsyncIterable<unknown>;
}

/**
 * The SDK's `query()`: the first start is refused as under managed settings, later ones stay
 * open, or every start is refused (`always`).
 */
function stubSdk(calls: Call[], always = false) {
  return ((args: { prompt: AsyncIterable<unknown>; options: Options }) => {
    const first = always || calls.length === 0;
    calls.push({ options: args.options, prompts: args.prompt });
    let finish = () => {};
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const q = {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          if (first) {
            args.options.stderr?.(REFUSAL);
            throw new Error("Claude Code process exited with code 1");
          }
          await done;
          return { done: true as const, value: undefined };
        },
      }),
      interrupt: async () => undefined,
      supportedModels: async () => [],
      supportedCommands: async () => [],
      close: () => finish(),
    };
    return q as unknown as Query;
  }) as unknown as ConstructorParameters<typeof ClaudeSession>[1]["query"];
}

/** Wait for a condition, with room for a busy machine. */
async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the condition");
    await new Promise((r) => setTimeout(r, 5));
  }
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codefactory-sideload-"));
  resetSideloadFallback();
});
afterEach(() => {
  resetSideloadFallback();
  rmSync(dir, { recursive: true, force: true });
});

describe("a Claude Code that refuses --mcp-config", () => {
  it("starts again with the servers in .mcp.json and sends the waiting message", async () => {
    const calls: Call[] = [];
    const opts: SessionOptions = {
      sessionId: "s1",
      role: "agent",
      cwd: dir,
      autonomy: "auto",
      mcpServers: [codefactory],
      additionalDirectories: [],
      planMode: false,
      codefactoryHome: join(dir, "home"),
    };
    const session = new ClaudeSession(opts, {
      executable: { kind: "native", path: "/bin/claude" } as never,
      query: stubSdk(calls),
    });
    // The first start is refused before any message is sent; the next one goes the new way.
    await until(() => sideloadFallbackOn());
    await session.send({ text: "hello", attachments: [] });
    await until(() => calls.length === 2);

    expect(calls.length).toBe(2);
    expect(calls[0]?.options.extraArgs).toEqual({ "mcp-config": expect.any(String) });
    expect(calls[1]?.options.extraArgs).toBeUndefined();
    expect(calls[1]?.options.env?.CODEFACTORY_MCP_CODEFACTORY_AUTHORIZATION).toBe(TOKEN);
    const file = join(dir, ".mcp.json");
    expect(readFileSync(file, "utf8")).not.toContain(TOKEN);
    const first = await calls[1]?.prompts[Symbol.asyncIterator]().next();
    expect(JSON.stringify(first?.value)).toContain("hello");

    await session.close();
    expect(existsSync(file)).toBe(false);
  });

  it("fails the turn as blocked when the project file is refused too, so failover moves on", async () => {
    const calls: Call[] = [];
    const session = new ClaudeSession(
      {
        sessionId: "s2",
        role: "agent",
        cwd: dir,
        autonomy: "auto",
        mcpServers: [codefactory],
        additionalDirectories: [],
        planMode: false,
        codefactoryHome: join(dir, "home"),
      },
      { executable: { kind: "native", path: "/bin/claude" } as never, query: stubSdk(calls, true) },
    );
    const events: Array<{ type: string; error?: { kind?: string; retryable?: boolean } }> = [];
    void (async () => {
      for await (const e of session.events) events.push(e as (typeof events)[number]);
    })();
    await until(() => sideloadFallbackOn());
    await session.send({ text: "hello", attachments: [] });
    await until(() => events.some((e) => e.type === "turn.failed"));

    const failed = events.find((e) => e.type === "turn.failed");
    expect(failed?.error).toMatchObject({ kind: "setup", retryable: false });
    await session.close();
  });
});
