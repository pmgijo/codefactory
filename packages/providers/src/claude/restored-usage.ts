import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Usage } from "@codefactory/contracts";
import { usageFromResult } from "./usage";

/** Claude Code's global config file: `.claude.json` in `CLAUDE_CONFIG_DIR`, else the home. */
export function claudeConfigFile(env: Record<string, string> | undefined): string {
  const configDir = env?.CLAUDE_CONFIG_DIR ?? process.env.CLAUDE_CONFIG_DIR;
  return path.join(configDir ?? os.homedir(), ".claude.json");
}

/**
 * The running totals a Claude Code process starts from when it resumes `sessionId` in `cwd`.
 * On exit Claude Code saves its totals per project folder in its global config
 * (`lastSessionId`, `lastModelUsage`, `lastCost`), and a process that resumes that same
 * session counts on from them, so its first `result` carries the earlier processes' usage
 * too. Undefined when the folder's last session is another one, or the file can't be read.
 */
export function restoredUsage(opts: {
  configFile: string;
  cwd: string;
  sessionId: string;
}): Usage | undefined {
  let config: unknown;
  try {
    config = JSON.parse(readFileSync(opts.configFile, "utf8"));
  } catch {
    return undefined;
  }
  const projects = (config as { projects?: unknown }).projects;
  if (!projects || typeof projects !== "object") return undefined;
  const want = folderKey(opts.cwd);
  const entry = Object.entries(projects).find(([key]) => folderKey(key) === want)?.[1] as
    | { lastSessionId?: unknown; lastModelUsage?: unknown; lastCost?: unknown }
    | undefined;
  if (!entry || entry.lastSessionId !== opts.sessionId) return undefined;
  if (!entry.lastModelUsage || typeof entry.lastModelUsage !== "object") return undefined;
  return usageFromResult(
    { modelUsage: entry.lastModelUsage, total_cost_usd: entry.lastCost },
    undefined,
  );
}

/** A folder as Claude Code keys it (forward slashes), case-folded on Windows. */
function folderKey(folder: string): string {
  const key = path.resolve(folder).replaceAll("\\", "/").replace(/\/+$/, "");
  return process.platform === "win32" ? key.toLowerCase() : key;
}
