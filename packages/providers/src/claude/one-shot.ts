import { tmpdir } from "node:os";
import { UTILITY_DEFAULT_MODEL } from "@codefactory/contracts";
import type { ResolvedCommand } from "../util/exec";
import { explicitModel } from "../util/model";
import { str } from "../util/text";
import {
  type OneShotRequest,
  type OneShotUsage,
  oneShotSignal,
  type UtilityModel,
} from "../utility";
import { resultError } from "./errors";
import { claudeEnv, executableOptions } from "./options";
import { loadClaudeSdk } from "./sdk";

/** Default utility model: the CLI's small-model alias. */
export const CLAUDE_UTILITY_MODEL = UTILITY_DEFAULT_MODEL.claude;

/**
 * Why a one-shot's `result` was a failure, or `undefined` when it was a success. A failed API
 * request ends as `subtype: "success"` with `is_error: true` and the reason in `result`, so the
 * subtype alone says nothing.
 */
export function oneShotFailure(message: Record<string, unknown>): string | undefined {
  if (message.subtype === "success" && message.is_error !== true) return undefined;
  return resultError(message, {}).message;
}

/** The tokens and cost a one-shot's `result` message reports. */
export function oneShotUsage(message: Record<string, unknown>): OneShotUsage {
  const u = (message.usage ?? {}) as Record<string, unknown>;
  const n = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
  const cost = message.total_cost_usd;
  return {
    inputTokens: n(u.input_tokens),
    outputTokens: n(u.output_tokens),
    cacheReadTokens: n(u.cache_read_input_tokens),
    cacheWriteTokens: n(u.cache_creation_input_tokens),
    costUsd: typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null,
  };
}

/**
 * One-shot Claude call for the utility model: one turn, no tools, no MCP servers, no settings
 * or hooks loaded, nothing persisted.
 */
export class ClaudeUtilityModel implements UtilityModel {
  readonly providerId = "claude";
  readonly defaultModel = CLAUDE_UTILITY_MODEL;

  constructor(private readonly resolveExecutable: () => ResolvedCommand | undefined) {}

  async runOneShot(request: OneShotRequest): Promise<string> {
    const exe = this.resolveExecutable();
    if (!exe) throw new Error("Claude Code is not installed");
    const { signal, dispose } = oneShotSignal(request);
    const abortController = new AbortController();
    signal.addEventListener("abort", () => abortController.abort(), { once: true });
    try {
      const { query } = await loadClaudeSdk();
      const q = query({
        prompt: request.prompt,
        options: {
          ...executableOptions(exe),
          cwd: tmpdir(),
          model: explicitModel(request.model) ?? CLAUDE_UTILITY_MODEL,
          maxTurns: 1,
          tools: [],
          mcpServers: {},
          strictMcpConfig: true,
          settingSources: [],
          persistSession: false,
          permissionMode: "dontAsk",
          thinking: { type: "disabled" },
          ...(request.system ? { systemPrompt: request.system } : {}),
          env: claudeEnv(undefined, request.gateway),
          abortController,
        },
      });
      let text = "";
      for await (const message of q) {
        if (message.type === "assistant" && !message.parent_tool_use_id) {
          for (const block of message.message.content) {
            if (block.type === "text") text += block.text;
          }
        }
        if (message.type === "result") {
          request.onUsage?.(oneShotUsage(message as Record<string, unknown>));
          const failure = oneShotFailure(message as Record<string, unknown>);
          if (failure) throw new Error(`Utility model failed: ${failure}`);
          return (str(message, "result") ?? text).trim();
        }
      }
      if (signal.aborted)
        throw signal.reason instanceof Error ? signal.reason : new Error("Aborted");
      return text.trim();
    } finally {
      dispose();
    }
  }
}
