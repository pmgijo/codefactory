// A scripted stand-in for an ACP agent (`agent acp`, protocol version 1) and the Cursor CLI
// commands detection runs. No model is ever called.
//   agent.mjs --version        prints FAKE_ACP_VERSION (default 2026.10.22-abc1234)
//   agent.mjs status           prints FAKE_ACP_STATUS (default "Logged in as dev@example.com")
//   agent.mjs --list-models    prints a model list; FAKE_ACP_LIST_MODELS=auth fails like a CLI
//                              whose stored login can't be used (while `status` still says
//                              "Logged in")
//   agent.mjs acp              serves ACP on stdio; FAKE_ACP_NO_ACP=1 fails like an old CLI
// FAKE_ACP_LOG: every message the client sends, and every answer to the agent's requests
// (`{ method: "answer:<method>", params }`), one JSON line each.
// FAKE_ACP_SCRIPT: a JSON file of steps each `session/prompt` runs in order:
//   { "update": {...}, "session"? }       a session/update notification (`session`: a child's id)
//   { "request": "<method>", "params" }   an agent request, waiting for the client's answer
//                                         (`params.sessionId` sends it from a child session)
//   { "notify": "<method>", "params" }    an agent notification
//   { "hang": true }                      wait for session/cancel (the prompt then ends cancelled)
//   { "stopReason": "...", "usage": {} }  how the prompt ends (default end_turn)
// FAKE_ACP_LOAD=fail makes session/load fail; otherwise it replays a short history first,
// a subagent's child session included.
// FAKE_ACP_HOLD=<method> with FAKE_ACP_GATE=<file>: that request (`initialize`, `session/new`,
// ...) is answered only once the file exists, like a CLI slow to start; a gate file that says
// "exit" makes the agent exit instead of answering.
// Subagents: a client that opts in (`clientCapabilities.subagents` or `_meta.subagents`) gets
// `sessionCapabilities.subagents` back, as Cursor 2026.09.15+ does; FAKE_ACP_SUBAGENTS=0 acts
// like an older CLI that never reports it.
// { "mcpCall": { server, tool, arguments } } as a step starts that stdio MCP server from
// session/new, calls the tool and sends its text back as a message chunk (logged as
// `mcp:<tool>`), as an agent with stdio-only MCP support does.
// FAKE_ACP_NOTICE=<text>: session/new first sends that text as a message chunk, like a notice an
// agent prints while starting (a connector warning, say).
// FAKE_ACP_MCP_HTTP=0 leaves `mcpCapabilities.http` out of `initialize`, as Cline 3.0.76 does.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const log = process.env.FAKE_ACP_LOG;
const record = (entry) => {
  if (log) appendFileSync(log, `${JSON.stringify(entry)}\n`);
};

if (args[0] === "--version") {
  console.log(process.env.FAKE_ACP_VERSION ?? "2026.10.22-abc1234");
  process.exit(0);
}
if (args[0] === "status") {
  console.log(process.env.FAKE_ACP_STATUS ?? "Logged in as dev@example.com");
  process.exit(0);
}
if (args[0] === "--list-models") {
  if (process.env.FAKE_ACP_LIST_MODELS === "auth") {
    console.error("Error: Authentication required. Run 'agent login', pass --api-key/--auth-token, or set CURSOR_API_KEY/CURSOR_AUTH_TOKEN.");
    process.exit(1);
  }
  console.log("Available models\n\nauto - Auto (current)\ngpt-5 - GPT-5\nsonnet-4.5 - Claude 4.5 Sonnet");
  process.exit(0);
}
if ((args[0] !== "acp" && args[0] !== "--acp") || process.env.FAKE_ACP_NO_ACP === "1") {
  console.error(`error: unknown command '${args[0] ?? ""}'`);
  process.exit(1);
}

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const script = process.env.FAKE_ACP_SCRIPT
  ? JSON.parse(readFileSync(process.env.FAKE_ACP_SCRIPT, "utf8"))
  : [{ update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } } }];
const waiting = new Map();
let nextId = 1000;
let session = "sess-1";
let cancel = () => {};
let mcpServers = [];

/** Start a stdio MCP server, call one tool, and return the result (or the error). */
async function callMcp({ server, tool, arguments: args = {} }) {
  const spec = mcpServers.find((s) => s.name === server && s.command);
  if (!spec) return { error: `no stdio MCP server ${server}` };
  const env = { ...process.env, ...Object.fromEntries(spec.env.map((e) => [e.name, e.value])) };
  const child = spawn(spec.command, spec.args, { env, stdio: ["pipe", "pipe", "inherit"] });
  const pending = new Map();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const m = JSON.parse(line);
    pending.get(m.id)?.(m);
    pending.delete(m.id);
  });
  let id = 0;
  const rpc = (method, params) =>
    new Promise((resolve) => {
      pending.set(++id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-acp", version: "1" } });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  const listed = await rpc("tools/list", {});
  const known = (listed.result?.tools ?? []).some((t) => t.name === tool);
  const called = known ? await rpc("tools/call", { name: tool, arguments: args }) : { error: `no tool ${tool}` };
  child.kill();
  return called.result ?? { error: called.error };
}

const modelOption = (current = "auto") => ({
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue: current,
  options: [
    { value: "auto", name: "Auto" },
    { value: "gpt-5", name: "GPT-5" },
    { value: "sonnet-4.5", name: "Claude 4.5 Sonnet" },
  ],
});
const modes = {
  currentModeId: "agent",
  availableModes: [{ id: "agent" }, { id: "plan" }, { id: "ask" }],
};

/** Send an agent request and wait for the answer. */
function ask(method, params) {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, (answer) => {
      record({ method: `answer:${method}`, params: answer });
      resolve(answer);
    });
    send({ id, method, params: { sessionId: session, ...params } });
  });
}

const update = (u, sessionId = session) =>
  send({ method: "session/update", params: { sessionId, update: u } });

async function prompt(msg) {
  let cancelled = false;
  const hang = new Promise((resolve) => {
    cancel = () => {
      cancelled = true;
      resolve();
    };
  });
  let end = { stopReason: "end_turn" };
  for (const step of script) {
    if (cancelled) break;
    if (step.update) update(step.update, step.session);
    else if (step.notify) send({ method: step.notify, params: { sessionId: session, ...step.params } });
    else if (step.request) await ask(step.request, step.params ?? {});
    else if (step.mcpCall) {
      const result = await callMcp(step.mcpCall);
      record({ method: `mcp:${step.mcpCall.tool}`, params: result });
      const text = result.content?.[0]?.text ?? JSON.stringify(result.error);
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
    } else if (step.hang) await hang;
    else if (step.stopReason) end = { stopReason: step.stopReason, ...(step.usage ? { usage: step.usage } : {}) };
  }
  send({ id: msg.id, result: cancelled ? { stopReason: "cancelled" } : end });
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method) {
    const resolve = waiting.get(msg.id);
    waiting.delete(msg.id);
    return resolve?.(msg.result ?? { error: msg.error });
  }
  record({ method: msg.method, params: msg.params });
  const gate = process.env.FAKE_ACP_GATE;
  if (gate && msg.method === process.env.FAKE_ACP_HOLD && !existsSync(gate)) {
    const retry = setInterval(() => {
      if (!existsSync(gate)) return;
      clearInterval(retry);
      if (readFileSync(gate, "utf8").trim() === "exit") process.exit(1);
      handle(msg);
    }, 10);
    return;
  }
  handle(msg);
});

function handle(msg) {
  switch (msg.method) {
    case "initialize": {
      const caps = msg.params?.clientCapabilities ?? {};
      const subagents =
        process.env.FAKE_ACP_SUBAGENTS !== "0" && !!(caps.subagents || caps._meta?.subagents);
      return send({
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: true,
            promptCapabilities: { image: true },
            // FAKE_ACP_MCP_HTTP=0: like Cline 3.0.76, no `mcpCapabilities` (stdio MCP only).
            ...(process.env.FAKE_ACP_MCP_HTTP === "0" ? {} : { mcpCapabilities: { http: true } }),
            sessionCapabilities: { list: {}, ...(subagents ? { subagents: {} } : {}) },
          },
          authMethods: [{ id: "cursor_login", name: "Cursor" }],
        },
      });
    }
    case "session/new":
      mcpServers = msg.params?.mcpServers ?? [];
      // FAKE_ACP_NOTICE: a message the agent sends while starting, before any prompt.
      if (process.env.FAKE_ACP_NOTICE) {
        update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: process.env.FAKE_ACP_NOTICE } });
      }
      return send({ id: msg.id, result: { sessionId: session, modes, configOptions: [modelOption()] } });
    case "session/load":
      if (process.env.FAKE_ACP_LOAD === "fail") {
        return send({ id: msg.id, error: { code: -32002, message: "Session not found" } });
      }
      session = msg.params.sessionId;
      mcpServers = msg.params?.mcpServers ?? [];
      update({ sessionUpdate: "user_message_chunk", content: { type: "text", text: "old question" } });
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "old answer" } });
      // An old subagent's run, child session included: history, never news.
      update({ sessionUpdate: "subagent_spawned", subagentSessionId: "sub-old", name: "Old task" });
      update(
        { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "old child" } },
        "sub-old",
      );
      update({ sessionUpdate: "subagent_state_update", subagentSessionId: "sub-old", state: "completed" });
      // The replay includes the mode the old session ended in.
      update({ sessionUpdate: "current_mode_update", currentModeId: "agent" });
      return send({ id: msg.id, result: { modes, configOptions: [modelOption()] } });
    case "session/set_mode":
      send({ id: msg.id, result: {} });
      return update({ sessionUpdate: "current_mode_update", currentModeId: msg.params.modeId });
    case "session/set_config_option":
      return send({ id: msg.id, result: { configOptions: [modelOption(msg.params.value)] } });
    case "session/prompt":
      return void prompt(msg);
    case "session/cancel":
      return cancel();
    case "cursor/list_available_models":
      return send({
        id: msg.id,
        result: { models: [{ modelId: "gpt-5", displayName: "GPT-5" }, { modelId: "sonnet-4.5" }] },
      });
    default:
      if (msg.id !== undefined) send({ id: msg.id, result: {} });
  }
}
