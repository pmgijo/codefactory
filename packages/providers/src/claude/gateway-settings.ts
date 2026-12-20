import { existsSync } from "node:fs";
import type { SessionOptions } from "@codefactory/contracts";
import { claudeGatewayEnv } from "../util/gateway";
import { type PrivateMcpConfig, writePrivateMcpConfig } from "../util/private-mcp-config";

/**
 * The company model gateway (§7.6) as a private settings file for Claude Code's `--settings`
 * (the SDK's `settings`). Claude Code applies the `env` of the user's own settings
 * (`~/.claude/settings.json`) over the environment it was started with, so a gateway address or
 * key kept there would win over CodeFactory's. Flag settings rank above the user's, so with this
 * file CodeFactory's gateway wins for the sessions it starts, and the user's files are untouched.
 *
 * Never on the command line, where any local process could read the key: a file only this user
 * can read, in the same private folder as the MCP config, removed when the session closes.
 * Absent when no gateway is on, so such sessions start exactly as before.
 */
export class ClaudeGatewaySettings {
  private written: PrivateMcpConfig | undefined;

  constructor(
    private readonly opts: Pick<SessionOptions, "sessionId" | "gateway" | "codefactoryHome">,
  ) {}

  /** The file's path, none without a gateway. Written again when it went missing. */
  file(): string | undefined {
    if (!this.opts.gateway) return undefined;
    if (this.written && existsSync(this.written.file)) return this.written.file;
    this.remove();
    this.written = writePrivateMcpConfig({
      sessionId: `${this.opts.sessionId}-gateway`,
      ...(this.opts.codefactoryHome ? { codefactoryHome: this.opts.codefactoryHome } : {}),
      config: { env: claudeGatewayEnv(this.opts.gateway) },
    });
    return this.written.file;
  }

  /** Delete the file and its folder (when the session closes). */
  remove(): void {
    try {
      this.written?.remove();
    } catch {
      // Best effort: the folder is private to this user.
    }
    this.written = undefined;
  }
}
