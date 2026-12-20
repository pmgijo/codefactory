import { spawnSync } from "node:child_process";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { McpServerConfig } from "@codefactory/contracts";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { acpMcpServers } from "../src/acp/config";
import { stdioBridge } from "../src/acp/mcp-bridge";
import type { ProviderSession } from "../src/adapter";
import { TestAcpAdapter } from "./support/acp-test-adapter";
import { fakeAcp, fakeAgent, Reader, type Step } from "./support/fake-acp";

/**
 * Issue #15: factory sessions on an ACP agent that reports no `mcpCapabilities.http` couldn't
 * call CodeFactory's MCP tools (`finish`, `factory_submit_analysis`, `factory_submit_review`):
 * CodeFactory's own server is an HTTP one, so it was left out. It now reaches such agents through
 * a stdio bridge.
 */

const TOOLS = ["finish", "factory_submit_analysis", "factory_submit_review"];
const TOKEN = "cdm_test_token";

/** A Streamable HTTP MCP endpoint that answers in SSE, as CodeFactory's server does. */
const seen: IncomingHttpHeaders[] = [];
let http: Server;
let url = "";
beforeAll(async () => {
  http = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      seen.push(req.headers);
      if (req.headers.authorization !== `Bearer ${TOKEN}`) {
        res.writeHead(401).end();
        return;
      }
      const msg = JSON.parse(body);
      if (msg.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      const result =
        msg.method === "initialize"
          ? {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "cf" },
            }
          : msg.method === "tools/list"
            ? { tools: TOOLS.map((name) => ({ name, inputSchema: { type: "object" } })) }
            : { content: [{ type: "text", text: `recorded ${msg.params.name}` }] };
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })}\n\n`,
      );
    });
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
});
afterAll(() => new Promise<void>((resolve) => http.close(() => resolve())));

const acp = fakeAcp();
const sessions: ProviderSession[] = [];
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

describe("An ACP agent without HTTP MCP support", () => {
  it("calls finish, factory_submit_analysis and factory_submit_review through CodeFactory's server", async () => {
    const codefactory: McpServerConfig = {
      transport: "http",
      name: "codefactory",
      url,
      headers: { Authorization: `Bearer ${TOKEN}` },
      toolTimeoutSec: 600,
      trusted: true,
    };
    const steps: Step[] = TOOLS.map((tool) => ({ mcpCall: { server: "codefactory", tool } }));
    const adapter = new TestAcpAdapter({ executable: fakeAgent });
    const session = await adapter.openSession(
      acp.options(steps, { mcpServers: [codefactory], env: { FAKE_ACP_MCP_HTTP: "0" } }),
    );
    sessions.push(session);
    await new Reader(session).turn("Submit your review");

    for (const tool of TOOLS) {
      expect(acp.logged(`mcp:${tool}`)[0]?.params).toEqual({
        content: [{ type: "text", text: `recorded ${tool}` }],
      });
    }
    // The token travels in the bridge's environment, never on its command line.
    const [opened] = acp.logged("session/new");
    const [server] = (opened?.params.mcpServers ?? []) as { name: string; args: string[] }[];
    expect(server?.name).toBe("codefactory");
    expect(server?.args.join(" ")).not.toContain(TOKEN);
    expect(seen.at(-1)?.["mcp-protocol-version"]).toBe("2025-06-18");
    expect(adapter.capabilities().mcp).toBe(true);
  });

  it("bridges only servers on 127.0.0.1 and leaves the others out", () => {
    const remote: McpServerConfig = {
      transport: "http",
      name: "remote",
      url: "https://mcp.example.com/mcp",
      headers: {},
      trusted: false,
    };
    const local = { ...remote, name: "codefactory", url: "http://127.0.0.1:5000/mcp" };
    const { servers, skipped } = acpMcpServers([remote, local], false);
    expect(servers.map((s) => s.name)).toEqual(["codefactory"]);
    expect(skipped).toEqual(["remote"]);
  });

  it("the bridge refuses an endpoint off 127.0.0.1 and never prints the token", () => {
    const bridge = stdioBridge({
      transport: "http",
      name: "x",
      url: "http://localhost.example.com/mcp",
      headers: { Authorization: `Bearer ${TOKEN}` },
      trusted: true,
    });
    const env = Object.fromEntries(bridge.env.map((e) => [e.name, e.value]));
    const run = spawnSync(bridge.command, bridge.args, { env, input: "", encoding: "utf8" });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("only 127.0.0.1");
    expect(`${run.stdout}${run.stderr}`).not.toContain(TOKEN);
  });
});
