import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { GatewayConfig, SandboxGatewaySource, Settings } from "@codefactory/contracts";

/**
 * Find the model gateway a sandbox's Claude Code should use, on this machine, with nothing asked
 * (`docs/remote-runners.md` §14, "Through a gateway"): CodeFactory's own gateway settings (with
 * the key from the keychain) when they are complete, else the gateway the user's Claude Code
 * settings point at (`~/.claude/settings.json`, its `env`). Only model-routing variables are
 * taken from there; they are read at each session start, never stored or logged.
 */

/** A gateway found, with where, and what a restricted sandbox must be allowed to reach for it. */
export interface FoundGateway {
  source: SandboxGatewaySource;
  config: GatewayConfig;
  hosts: string[];
}

/** No gateway, and why. */
export interface NoGateway {
  problem: string;
}

/** Claude Code variables that say where its model calls go and how they are signed in. */
const ROUTING = new Set([
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_SKIP_BEDROCK_AUTH",
  "CLAUDE_CODE_SKIP_VERTEX_AUTH",
  "AWS_REGION",
  "AWS_BEARER_TOKEN_BEDROCK",
  "CLOUD_ML_REGION",
  "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
  "MAX_THINKING_TOKENS",
  "DISABLE_PROMPT_CACHING",
]);
const ADDRESSES = ["ANTHROPIC_BASE_URL", "ANTHROPIC_BEDROCK_BASE_URL", "ANTHROPIC_VERTEX_BASE_URL"];
const KEYS = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "AWS_BEARER_TOKEN_BEDROCK"];

function isRouting(name: string): boolean {
  return name.startsWith("ANTHROPIC_") || ROUTING.has(name);
}

function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.hostname : null;
  } catch {
    return null;
  }
}

/** A key in a custom header (`x-portkey-api-key: …`, `x-api-key: …`). */
function headerKey(headers: string | undefined): string | undefined {
  for (const line of (headers ?? "").split("\n")) {
    const match = /^\s*[\w-]*(?:api-key|authorization)[\w-]*\s*:\s*(.+?)\s*$/i.exec(line);
    if (match?.[1]) return match[1];
  }
  return undefined;
}

/** The gateway in Claude Code's settings (`settings.json`), from its `env`. */
export function gatewayFromClaudeSettings(settings: unknown): FoundGateway | NoGateway {
  const raw = settings && typeof settings === "object" ? (settings as Record<string, unknown>) : {};
  const env = raw.env && typeof raw.env === "object" ? (raw.env as Record<string, unknown>) : {};
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (isRouting(name) && typeof value === "string" && value.trim() && !value.includes("\r")) {
      vars[name] = value;
    }
  }
  const address = ADDRESSES.map((name) => vars[name]).find(Boolean);
  if (!address) {
    return { problem: "Claude Code's settings on this machine don't point at a model gateway" };
  }
  const hosts = [
    ...new Set(ADDRESSES.map((n) => vars[n] && hostOf(vars[n])).filter((h): h is string => !!h)),
  ];
  if (hosts.length === 0) {
    return { problem: `Claude Code's gateway address isn't an http(s) address: ${address}` };
  }
  const key =
    KEYS.map((name) => vars[name]).find(Boolean) ?? headerKey(vars.ANTHROPIC_CUSTOM_HEADERS);
  if (!key) {
    return {
      problem:
        typeof raw.apiKeyHelper === "string"
          ? "Claude Code gets its gateway key from a helper command on this machine, which a container can't run. Set the gateway under Settings > Model gateway instead"
          : "Claude Code's settings name a gateway but no key for it. Set the gateway under Settings > Model gateway instead",
    };
  }
  const model = vars.ANTHROPIC_MODEL;
  return {
    source: "claude-settings",
    hosts,
    config: {
      kind: "portkey",
      url: address,
      apiKey: key,
      ...(model ? { model } : {}),
      claudeEnv: vars,
    },
  };
}

/** Read `<home>/.claude/settings.json`; null when it is missing or isn't JSON. */
export function readClaudeSettings(userHome: string): unknown {
  try {
    return JSON.parse(readFileSync(join(userHome, ".claude", "settings.json"), "utf8"));
  } catch {
    return null;
  }
}

export interface DetectDeps {
  gateway: Settings["gateway"];
  /** The gateway key from the keychain. */
  gatewayKey: () => Promise<string | null>;
  /** The user's Claude Code settings (`readClaudeSettings`). */
  claudeSettings: () => unknown;
}

/** The gateway sandboxes use: CodeFactory's own first, else Claude Code's. */
export async function detectGateway(deps: DetectDeps): Promise<FoundGateway | NoGateway> {
  const g = deps.gateway;
  if (g.enabled && g.url) {
    const apiKey = await deps.gatewayKey().catch(() => null);
    const host = hostOf(g.url);
    if (apiKey && host) {
      return {
        source: "codefactory",
        hosts: [host],
        config: {
          kind: g.kind,
          url: g.url,
          apiKey,
          ...(g.providerSlug ? { providerSlug: g.providerSlug } : {}),
          ...(g.model ? { model: g.model } : {}),
        },
      };
    }
  }
  return gatewayFromClaudeSettings(deps.claudeSettings());
}
