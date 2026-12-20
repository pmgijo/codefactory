import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { McpServerConfig } from "@codefactory/contracts";
import { claudeMcpServers } from "./options";

/**
 * The fallback for a Claude Code that refuses `--mcp-config`. An organization can turn on the
 * managed setting `disableSideloadFlags`, and the CLI then exits at start with "--mcp-config is
 * disabled by your organization's managed settings". Servers in a project's `.mcp.json` are not
 * sideloaded, so the session's servers go there instead (§15).
 *
 * The file never holds a secret. Every header value and server env value is a `${VAR}` reference,
 * and the values themselves reach the CLI in its environment (`env`), which only the process and
 * its owner can read, as the private file did. The names depend on the server and the header only,
 * so two sessions in one folder write the same file and each passes its own values.
 */

/** Text Claude Code prints when managed settings turn the flag off. */
const SIDELOAD_BLOCKED =
  /disableSideloadFlags|--(mcp-config|settings) is disabled by your organization/i;

/** Did Claude Code refuse to start because managed settings disable its sideload flags? */
export function isSideloadBlocked(...texts: (string | undefined)[]): boolean {
  return texts.some((text) => text !== undefined && SIDELOAD_BLOCKED.test(text));
}

/**
 * Once one session has seen the refusal, every later session in this process goes straight to
 * the project file instead of failing first. The policy belongs to the machine, so it doesn't
 * change while the runner lives.
 */
let fallback = false;

export function sideloadFallbackOn(): boolean {
  return fallback;
}

export function enableSideloadFallback(): void {
  fallback = true;
}

/** For tests: forget a refusal seen earlier. */
export function resetSideloadFallback(): void {
  fallback = false;
}

const FILE_NAME = ".mcp.json";

/** `codefactory` + `Authorization` -> `CODEFACTORY_MCP_CODEFACTORY_AUTHORIZATION`. */
function variable(...parts: string[]): string {
  return `CODEFACTORY_MCP_${parts.map((p) => p.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()).join("_")}`;
}

/**
 * The servers as `.mcp.json` entries with `${VAR}` in place of every header value and server env
 * value, and the environment those names stand for.
 */
export function projectMcpServers(servers: readonly McpServerConfig[]): {
  mcpServers: Record<string, unknown>;
  env: Record<string, string>;
} {
  const env: Record<string, string> = {};
  const hide = (server: string, values: Record<string, string> | undefined) => {
    if (!values) return undefined;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(values)) {
      const name = variable(server, key);
      // A scheme (`Bearer `) stays in the file; only the token moves to the environment.
      const scheme =
        key.toLowerCase() === "authorization" ? /^(?:Bearer|Basic)\s+/i.exec(value) : null;
      env[name] = scheme ? value.slice(scheme[0].length) : value;
      out[key] = `${scheme ? scheme[0] : ""}\${${name}}`;
    }
    return out;
  };
  const mcpServers: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(claudeMcpServers(servers))) {
    if ("headers" in entry && entry.headers) {
      mcpServers[name] = { ...entry, headers: hide(name, entry.headers) };
    } else if ("env" in entry && entry.env) {
      mcpServers[name] = { ...entry, env: hide(name, entry.env) };
    } else {
      mcpServers[name] = entry;
    }
  }
  return { mcpServers, env };
}

interface Entry {
  /** The file as it was before the first session wrote to it; null: there was none. */
  original: string | null;
  owners: Map<string, Record<string, unknown>>;
}

/** One entry per file, shared by the sessions that work in the same folder. */
const files = new Map<string, Entry>();

/** Add `.mcp.json` to the repository's local exclude list, so a commit never picks it up. */
function excludeFromGit(cwd: string): void {
  try {
    const out = execFileSync("git", ["rev-parse", "--git-path", "info/exclude"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5_000,
    }).trim();
    if (!out) return;
    const exclude = path.resolve(cwd, out);
    const current = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
    if (current.split(/\r?\n/).some((line) => line.trim() === `/${FILE_NAME}`)) return;
    appendFileSync(
      exclude,
      `${current === "" || current.endsWith("\n") ? "" : "\n"}/${FILE_NAME}\n`,
    );
  } catch {
    // Not a git folder, or git is missing: nothing to exclude.
  }
}

function render(entry: Entry): string {
  let base: Record<string, unknown> = {};
  try {
    const parsed: unknown = entry.original ? JSON.parse(entry.original) : {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      base = parsed as Record<string, unknown>;
    }
  } catch {
    // An unreadable file is left as it was on restore; the session's servers go in a new one.
  }
  const existing = (base.mcpServers ?? {}) as Record<string, unknown>;
  const ours = Object.assign({}, ...entry.owners.values()) as Record<string, unknown>;
  return `${JSON.stringify({ ...base, mcpServers: { ...existing, ...ours } }, null, 2)}\n`;
}

/**
 * A session's servers in its folder's `.mcp.json`, written for the session's lifetime and put
 * back (or deleted) when the last session using the file closes.
 */
export class ClaudeProjectMcpConfig {
  private installed = false;

  constructor(
    private readonly opts: {
      sessionId: string;
      cwd: string;
      mcpServers: readonly McpServerConfig[];
    },
  ) {}

  /** Write the servers; the environment variables the file refers to. Safe to call again. */
  install(): Record<string, string> {
    const { mcpServers, env } = projectMcpServers(this.opts.mcpServers);
    const file = path.join(this.opts.cwd, FILE_NAME);
    let entry = files.get(file);
    if (!entry) {
      entry = { original: existsSync(file) ? readFileSync(file, "utf8") : null, owners: new Map() };
      files.set(file, entry);
      excludeFromGit(this.opts.cwd);
    }
    entry.owners.set(this.opts.sessionId, mcpServers);
    writeFileSync(file, render(entry), { mode: 0o600 });
    this.installed = true;
    return env;
  }

  /** Take the session's servers out; the file as it was before when no session is left. */
  remove(): void {
    if (!this.installed) return;
    this.installed = false;
    const file = path.join(this.opts.cwd, FILE_NAME);
    const entry = files.get(file);
    if (!entry) return;
    entry.owners.delete(this.opts.sessionId);
    try {
      if (entry.owners.size > 0) {
        writeFileSync(file, render(entry), { mode: 0o600 });
        return;
      }
      files.delete(file);
      if (entry.original === null) rmSync(file, { force: true });
      else writeFileSync(file, entry.original);
    } catch {
      // Best effort: the file holds no secret.
    }
  }
}
