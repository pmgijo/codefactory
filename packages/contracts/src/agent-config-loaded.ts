import { z } from "zod";
import { AgentConfigFile, McpServerEntry } from "./agent-config";
import { HookEntry, HookSource } from "./agent-config-hooks";
import { AgentSkill } from "./agent-config-skills";
import { Id } from "./common";

/**
 * What's loaded (§12.4): for one session, the memory files, skills, subagents, MCP servers and
 * hooks its provider takes from its working directory. Built from what the agent reports it
 * loaded where it reports that, matched with each provider's discovery rules (`basis`).
 */

/**
 * The hooks that apply to a session's working folder. For Claude Code: `~/.claude/settings.json`,
 * the working folder's own `.claude/settings.json` (no parent fallback), and
 * `.claude/settings.local.json` at the repository root (the main checkout's root for a
 * worktree), or beside the shared file on Windows and outside a git repository.
 */
export const LoadedHooks = z.object({
  /** The settings files that apply, lowest precedence first (user, project, local). */
  sources: z.array(HookSource),
  /** The hooks those files define, in the same order. Hooks on CodeFactory's shelf don't run and aren't listed. */
  hooks: z.array(HookEntry),
  /**
   * The settings file whose `disableAllHooks: true` wins after precedence (local over project
   * over user), so none of the listed hooks run; null when hooks are on.
   */
  disabledBy: z.string().nullable(),
});
export type LoadedHooks = z.infer<typeof LoadedHooks>;

/**
 * A file a provider loads that CodeFactory lists but doesn't edit: instructions, rules, skills
 * or agents of a provider outside `AgentConfigProvider` (§12.4).
 */
export const LoadedProviderFile = z.object({
  kind: z.enum(["memory", "rule", "skill", "subagent"]),
  scope: z.enum(["user", "project"]),
  /** The file name, or the skill or agent name. */
  name: z.string(),
  /** Shown relative to the working folder (project files) or `~` (user files). */
  displayPath: z.string(),
  absolutePath: z.string(),
});
export type LoadedProviderFile = z.infer<typeof LoadedProviderFile>;

/**
 * `GET /api/sessions/:id/agent-config/loaded`: what the session's provider loads into its
 * context from its working directory, in load order.
 */
export const LoadedAgentConfig = z.object({
  sessionId: Id,
  provider: z.string(),
  cwd: z.string(),
  /** Memory, rule and auto-memory files that exist, broadest scope first. */
  memory: z.array(AgentConfigFile),
  /** Skills found from the working directory, switched-off ones included (`enabled: false`). */
  skills: z.array(AgentSkill),
  subagents: z.array(AgentConfigFile),
  /** Enabled MCP servers, including CodeFactory's own. */
  mcpServers: z.array(McpServerEntry),
  /** Hooks from the provider's settings files; null when its native config has no hooks. */
  hooks: LoadedHooks.nullable(),
  /**
   * How this list was made. `reported`: the agent said what it loaded when the session started
   * (`ReportedLoaded`), and no files matched. `reported_and_files`: that report, matched with the
   * files found on disk. `files`: only files found by the provider's discovery rules, because the
   * agent reports nothing (or hasn't yet). Absent on older servers, which only read files.
   */
  basis: z.enum(["reported", "reported_and_files", "files"]).default("files"),
  /** The plugins the agent reported loading (Claude Code's `system/init` `plugins`). */
  plugins: z.array(z.object({ name: z.string(), path: z.string() })).default([]),
  /**
   * Skills and subagents the agent reported loading that have no file in the folders read here:
   * they come from a plugin, an organisation's synced set, or are built into the agent.
   */
  reportedOnly: z
    .object({ skills: z.array(z.string()), subagents: z.array(z.string()) })
    .default({ skills: [], subagents: [] }),
  /**
   * Instruction, skill and agent files of providers whose native config CodeFactory doesn't edit
   * (GitHub Copilot, Cline, Cursor, Gemini CLI, OpenCode), found by their documented locations.
   * Read-only; empty for Claude Code and Codex, whose files are in `memory`, `skills` and
   * `subagents`.
   */
  providerFiles: z.array(LoadedProviderFile).default([]),
});
export type LoadedAgentConfig = z.infer<typeof LoadedAgentConfig>;

/**
 * What an agent reported loading when its session started (Claude Code's `system/init`): skill
 * and subagent names, plugin ones included, and its plugins. Carried on `session.updated`.
 */
export const ReportedLoaded = z.object({
  skills: z.array(z.string()),
  subagents: z.array(z.string()),
  plugins: z.array(z.object({ name: z.string(), path: z.string() })),
});
export type ReportedLoaded = z.infer<typeof ReportedLoaded>;
