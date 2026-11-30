import type { McpServerConfig } from "@codefactory/contracts";
import { isElectronRuntime } from "../util/exec";
import type { AcpMcpServer } from "./protocol";

type HttpServer = Extract<McpServerConfig, { transport: "http" }>;

/**
 * A stdio MCP server that forwards each JSON-RPC line to a Streamable HTTP MCP endpoint (POST,
 * answered with JSON or SSE) and writes the answers back as lines. Runs as `node -e` on
 * CodeFactory's own Node, so nothing is installed or written to disk. The URL and headers come
 * from the environment, so the bearer token never goes on a command line (§15), and it is never
 * logged. The bridge only connects to 127.0.0.1 and never follows a redirect.
 */
const BRIDGE_SOURCE = `
const url = process.env.MCP_BRIDGE_URL || "";
const headers = JSON.parse(process.env.MCP_BRIDGE_HEADERS || "{}");
delete process.env.MCP_BRIDGE_HEADERS;
let host = "";
try { host = new URL(url).hostname; } catch {}
if (host !== "127.0.0.1") {
  process.stderr.write("codefactory MCP bridge: only 127.0.0.1 endpoints are allowed\\n");
  process.exit(1);
}
let sessionId;
let protocol;
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
const answers = (m) => {
  for (const one of Array.isArray(m) ? m : [m]) {
    const v = one && one.result && one.result.protocolVersion;
    if (typeof v === "string") protocol = v;
  }
  out(m);
};
async function forward(line) {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const id = Array.isArray(msg) ? undefined : msg.id;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        ...headers,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
        ...(protocol ? { "mcp-protocol-version": protocol } : {}),
      },
      body: line,
      redirect: "manual",
    });
    const sid = res.headers.get("mcp-session-id");
    if (sid) sessionId = sid;
    const text = await res.text();
    let sent = false;
    if ((res.headers.get("content-type") || "").includes("text/event-stream")) {
      for (const event of text.split(/\\r?\\n\\r?\\n/)) {
        const data = event.split(/\\r?\\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\\n");
        if (!data) continue;
        try { answers(JSON.parse(data)); sent = true; } catch {}
      }
    } else if (text.trim()) {
      try { answers(JSON.parse(text)); sent = true; } catch {}
    }
    if (!sent && id !== undefined && id !== null && !res.ok) {
      out({ jsonrpc: "2.0", id, error: { code: -32000, message: "MCP server answered " + res.status } });
    }
  } catch (error) {
    if (id === undefined || id === null) return;
    out({ jsonrpc: "2.0", id, error: { code: -32000, message: "CodeFactory server unreachable (it may be restarting; call the same tool again in a few seconds): " + error.message } });
  }
}
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, i).trim();
    buffer = buffer.slice(i + 1);
    if (line) void forward(line);
  }
});
`;

/** Whether `url` is an http endpoint on 127.0.0.1, the only kind the bridge connects to. */
export function isLoopbackUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" && parsed.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

/**
 * An HTTP MCP server on 127.0.0.1 as a stdio one, for ACP agents that only take stdio servers (no
 * `mcpCapabilities.http`, as Cline): the agent starts the bridge, which forwards to `server`.
 */
export function stdioBridge(
  server: HttpServer,
  electron: boolean = isElectronRuntime(),
): Extract<AcpMcpServer, { command: string }> {
  const env = [
    { name: "MCP_BRIDGE_URL", value: server.url },
    { name: "MCP_BRIDGE_HEADERS", value: JSON.stringify(server.headers ?? {}) },
  ];
  if (electron) env.push({ name: "ELECTRON_RUN_AS_NODE", value: "1" });
  return { name: server.name, command: process.execPath, args: ["-e", BRIDGE_SOURCE], env };
}
