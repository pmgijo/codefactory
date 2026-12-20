import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { query, type SpawnedProcess, type SpawnOptions } from "@anthropic-ai/claude-agent-sdk";
import {
  CODEFACTORY_MCP_CONFIG_DIR,
  type McpServerConfig,
  type SessionOptions,
} from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderSession } from "../src/adapter";
import { buildQueryOptions } from "../src/claude/options";
import { ClaudeSession } from "../src/claude/session";
import { CopilotAdapter } from "../src/copilot";
import { TestAcpAdapter } from "./support/acp-test-adapter";

/**
 * MCP bearer tokens never go on an agent CLI's command line (§15): any local process can read a
 * command line (`ps`, `/proc/<pid>/cmdline`, Task Manager), and on Linux and macOS so can other
 * OS users. Every provider's spawn arguments are checked with CodeFactory's own MCP server in the
 * session, and the token is shown to reach the agent another way (stdin, a private file, the
 * environment), so the check can't pass by dropping the server.
 */

/** Every process the providers start through `spawnResolved`, by its final command line. */
const spawned = vi.hoisted(() => [] as string[][]);
vi.mock("../src/util/exec", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/util/exec")>();
  return {
    ...actual,
    spawnResolved: (...args: Parameters<typeof actual.spawnResolved>) => {
      const [file, argv] = actual.spawnArgs(args[0], args[1]);
      spawned.push([file, ...argv]);
      return actual.spawnResolved(...args);
    },
  };
});

const TOKEN = "cdm_secret_session_token";
const codefactory: McpServerConfig = {
  transport: "http",
  name: "codefactory",
  url: "http://127.0.0.1:5000/mcp",
  headers: { Authorization: `Bearer ${TOKEN}` },
  toolTimeoutSec: 600,
  trusted: true,
};

const fixture = (...parts: string[]) => ({
  kind: "node-script" as const,
  path: process.execPath,
  script: join(import.meta.dirname, "fixtures", ...parts),
});

let dir: string;
const sessions: ProviderSession[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codefactory-argv-"));
  spawned.length = 0;
});
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  rmSync(dir, { recursive: true, force: true });
});

function options(extra: Partial<SessionOptions> = {}): SessionOptions {
  return {
    sessionId: "s1",
    role: "agent",
    cwd: dir,
    autonomy: "auto",
    mcpServers: [codefactory],
    additionalDirectories: [],
    planMode: false,
    codefactoryHome: join(dir, "home"),
    ...extra,
  };
}

/** No command line carries the token or its header. */
function expectNoTokenIn(commandLines: string[][]): void {
  expect(commandLines.length).toBeGreaterThan(0);
  for (const line of commandLines) {
    const text = line.join(" ");
    expect(text).not.toContain("cdm_");
    expect(text).not.toContain("Bearer");
  }
}

/** A process that exits as soon as it is spawned: the SDK's own command line is what we keep. */
function exitingProcess(): SpawnedProcess {
  const proc = new EventEmitter() as EventEmitter & { exitCode: number | null };
  const stdout = new PassThrough();
  Object.assign(proc, { stdin: new PassThrough(), stdout, killed: false, exitCode: null });
  Object.assign(proc, { kill: () => true });
  setImmediate(() => {
    proc.exitCode = 1;
    stdout.end();
    proc.emit("exit", 1, null);
  });
  return proc as unknown as SpawnedProcess;
}

/**
 * A Claude session on the real Claude Agent SDK, whose `claude` command line is caught before
 * anything starts (`spawnClaudeCodeProcess`): no process, no model.
 */
async function claudeSession(
  opts: SessionOptions,
): Promise<{ session: ClaudeSession; spawn: SpawnOptions }> {
  let spawn: SpawnOptions | undefined;
  const session = new ClaudeSession(opts, {
    executable: { kind: "native", path: process.execPath },
    notesRoots: [],
    query: (params) =>
      query({
        ...params,
        options: {
          ...params.options,
          spawnClaudeCodeProcess: (o) => {
            spawn = o;
            return exitingProcess();
          },
        },
      }),
  });
  sessions.push(session);
  const deadline = Date.now() + 10_000;
  while (!spawn) {
    if (Date.now() > deadline) throw new Error("the SDK never spawned Claude");
    await new Promise((r) => setTimeout(r, 10));
  }
  return { session, spawn };
}

/** The value after `flag` on a command line. */
const flagValue = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe("MCP tokens stay off provider command lines", () => {
  it("Claude: the token goes in a private config file, not on the command line", async () => {
    const { spawn } = await claudeSession(options());
    expectNoTokenIn([[spawn.command, ...spawn.args]]);
    const file = flagValue(spawn.args, "--mcp-config") as string;
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      mcpServers: {
        codefactory: { type: "http", url: codefactory.url, headers: codefactory.headers },
      },
    });
  });

  it("Claude: the file is owner-only in its session's folder in CodeFactory's home, and removed on close", async () => {
    const home = join(dir, "home");
    const { session, spawn } = await claudeSession(options({ codefactoryHome: home }));
    const file = flagValue(spawn.args, "--mcp-config") as string;
    const folder = dirname(file);
    expect(dirname(folder)).toBe(join(home, CODEFACTORY_MCP_CONFIG_DIR));
    expect(basename(folder)).toMatch(/^session-s1-\w{6}$/);
    if (process.platform !== "win32") {
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(folder).mode & 0o777).toBe(0o700);
    }
    await session.close();
    expect(existsSync(file)).toBe(false);
    expect(existsSync(folder)).toBe(false);
  });

  it("Claude: without CodeFactory's home, the file goes to a private temp folder, removed on close", async () => {
    const { session, spawn } = await claudeSession(options({ codefactoryHome: undefined }));
    const file = flagValue(spawn.args, "--mcp-config") as string;
    expect(dirname(dirname(file))).toBe(tmpdir());
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    await session.close();
    expect(existsSync(dirname(file))).toBe(false);
  });

  it("Claude: a session without MCP servers writes no file", async () => {
    const { spawn } = await claudeSession(options({ mcpServers: [] }));
    expect(spawn.args).not.toContain("--mcp-config");
  });

  it("Claude: the query options never take MCP servers inline", () => {
    const build = (mcpConfigFile?: string) =>
      buildQueryOptions({
        session: options(),
        executable: { kind: "native", path: "/bin/claude" },
        canUseTool: async () => ({ behavior: "allow", updatedInput: {} }),
        hooks: {},
        abortController: new AbortController(),
        ...(mcpConfigFile ? { mcpConfigFile } : {}),
      });
    expect(() => build()).toThrow(/private config file/);
    const opts = build("/private/mcp.json");
    expect(opts.mcpServers).toBeUndefined();
    expect(opts.extraArgs).toEqual({ "mcp-config": "/private/mcp.json" });
  });

  it.each([
    ["GitHub Copilot", CopilotAdapter],
    ["Another ACP agent", TestAcpAdapter],
  ])("%s (ACP): the token goes over stdin (session/new)", async (_, Adapter) => {
    const log = join(dir, "acp.log");
    const script = join(dir, "script.json");
    writeFileSync(script, "[]");
    const adapter = new Adapter({ executable: fixture("fake-acp", "agent.mjs") });
    sessions.push(
      await adapter.openSession(options({ env: { FAKE_ACP_LOG: log, FAKE_ACP_SCRIPT: script } })),
    );
    expectNoTokenIn(spawned);
    expect(readFileSync(log, "utf8")).toContain(TOKEN);
  });

  it("An ACP agent without HTTP MCP (stdio bridge): the token goes in the bridge's environment", async () => {
    const log = join(dir, "acp.log");
    const script = join(dir, "script.json");
    writeFileSync(script, "[]");
    const adapter = new TestAcpAdapter({ executable: fixture("fake-acp", "agent.mjs") });
    const env = { FAKE_ACP_LOG: log, FAKE_ACP_SCRIPT: script, FAKE_ACP_MCP_HTTP: "0" };
    sessions.push(await adapter.openSession(options({ env })));
    expectNoTokenIn(spawned);
    const opened = readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .find((m) => m.method === "session/new");
    const [bridge] = opened.params.mcpServers as {
      command: string;
      args: string[];
      env: { name: string; value: string }[];
    }[];
    expectNoTokenIn([[bridge?.command ?? "", ...(bridge?.args ?? [])]]);
    expect(JSON.stringify(bridge?.env)).toContain(TOKEN);
    expect(bridge?.env.map((e) => e.name).filter((n) => /^CODEFACTORY_/i.test(n))).toEqual([]);
  });
});
