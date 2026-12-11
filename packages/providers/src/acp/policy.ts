import type { ApprovalAction, AutonomyLevel, SessionOptions } from "@codefactory/contracts";
import { levelAllows, mostSevere, touchesCodeFactory } from "../policy/assessment";
import { SessionCommands } from "../policy/command-names";
import { readOnlyCommandDenial } from "../policy/read-only";
import {
  classifyCommand,
  classifyFetch,
  classifyRead,
  classifyWrite,
  type RiskAssessment,
  type RiskContext,
} from "../policy/risk";
import { workdirRisk } from "../policy/workdir";
import { str } from "../util/text";
import { type AcpToolState, commandOf, mcpOf, mcpToolIndex, pathsOf, workdirOf } from "./items";

/** What CodeFactory does with one `session/request_permission`. */
export type AcpPolicyDecision =
  | { kind: "allow" }
  | { kind: "deny"; message: string }
  | { kind: "ask"; action: ApprovalAction; reason: string };

const ALLOW: AcpPolicyDecision = { kind: "allow" };

/** The policy for a session's options: its level, worktree, role and MCP servers. */
export function policyFor(opts: SessionOptions): AcpPolicy {
  return new AcpPolicy(
    opts.autonomy,
    {
      cwd: opts.cwd,
      extraRoots: opts.additionalDirectories,
      ...(opts.codefactoryHome ? { codefactoryHome: opts.codefactoryHome } : {}),
      ...(opts.artifactsDir ? { artifactsDir: opts.artifactsDir } : {}),
      ...(opts.env ? { env: { ...process.env, ...opts.env } } : {}),
    },
    opts.readOnly ?? false,
    trustedServers(opts),
    opts.mcpServers.map((s) => s.name),
    mcpToolIndex(opts.mcpServers.map((s) => ({ name: s.name, tools: toolsOf(s) }))),
  );
}

/** The tools a server listed (only CodeFactory's own HTTP server lists them). */
export function toolsOf(server: SessionOptions["mcpServers"][number]): string[] | undefined {
  return server.transport === "http" ? server.tools : undefined;
}

/** CodeFactory's own MCP servers, whose tools run without asking. */
export function trustedServers(opts: Pick<SessionOptions, "mcpServers">): string[] {
  return opts.mcpServers.filter((s) => s.transport === "http" && s.trusted).map((s) => s.name);
}

/** Kinds of tool call that change files. */
export const WRITE_KINDS = new Set(["edit", "delete", "move"]);

/**
 * CodeFactory's approval policy for an ACP agent (§11.2). The agent asks before the tool calls its
 * own rules gate (`session/request_permission`); this decides each ask with the same classifier
 * and levels as the other providers, so a level change applies from the next ask:
 * - read_only (or a read-only role) -> edits refused, commands only when read-only
 * - supervised -> every edit and command goes to the user, plus anything risky
 * - auto       -> only risky calls go to the user
 * - full       -> only writes outside the worktree go to the user
 * While planning, edits and writing commands are refused at every level. Tools of CodeFactory's
 * own (trusted) MCP servers never ask; other MCP and unknown tools ask under supervised and
 * are refused for read-only sessions.
 */
export class AcpPolicy {
  private readonly sessionAllow = new Set<string>();
  /** Ordinary commands allowed for the session by name, whatever their arguments. */
  private readonly sessionCommands: SessionCommands;
  /** Plan mode: no edits or writing commands at any level. */
  planning = false;

  constructor(
    private autonomy: AutonomyLevel,
    private readonly ctx: RiskContext,
    /** Read-only sessions (orchestrator, PMs). */
    private readonly readOnly = false,
    /** Names of MCP servers whose tools run without asking (CodeFactory's own). */
    private readonly trustedServers: readonly string[] = [],
    /** Names of every MCP server the session has, to recognise MCP tool calls. */
    private readonly mcpServers: readonly string[] = [],
    /** Tool name to server, for calls an agent titles with the bare tool name. */
    private readonly mcpTools: ReadonlyMap<string, string> = new Map(),
  ) {
    this.sessionCommands = new SessionCommands(ctx.shell);
  }

  get level(): AutonomyLevel {
    return this.autonomy;
  }

  get isReadOnly(): boolean {
    return this.readOnly || this.autonomy === "read_only";
  }

  setAutonomy(level: AutonomyLevel): void {
    this.autonomy = level;
    if (level === "read_only" || level === "unattended") {
      this.sessionAllow.clear();
      this.sessionCommands.clear();
    }
  }

  decide(call: AcpToolState): AcpPolicyDecision {
    // Only calls of kind `other` can be MCP calls (`mcpOf`): a command or an edit is judged
    // as one, whatever the agent titled it.
    const mcp = mcpOf(call, this.mcpServers, this.mcpTools);
    if (mcp && this.trustedServers.includes(mcp.server)) return ALLOW;
    if (!this.isReadOnly && !this.planning && this.sessionAllow.has(this.key(call))) return ALLOW;
    const kind = typeof call.kind === "string" ? call.kind : "other";
    if (kind === "execute") return this.shell(call);
    if (WRITE_KINDS.has(kind)) return this.edit(call);
    if (kind === "read" || kind === "search") {
      return this.gate(this.firstRisk(pathsOf(call, this.ctx.cwd), classifyRead), undefined, true);
    }
    if (kind === "fetch") {
      const url = str(call.rawInput, "url");
      return url
        ? this.gate(classifyFetch(url, this.ctx))
        : this.unknown("network", "The agent asks to use the web");
    }
    if (kind === "think") return ALLOW;
    if (kind === "switch_mode") {
      if (this.isReadOnly) return { kind: "deny", message: "This session cannot change its mode." };
      // Leaving plan mode is the plan approval: the user decides it at every level.
      if (this.planning) {
        if (this.autonomy === "unattended") return ALLOW;
        return {
          kind: "ask",
          action: "plan",
          reason: "The agent asks to leave plan mode and start",
        };
      }
      return this.unknown("other", "The agent asks to change its mode");
    }
    return this.unknown(
      mcp ? "tool" : "other",
      mcp ? `The agent asks to run ${mcp.server}: ${mcp.tool}` : "The agent asks before this tool",
      call,
    );
  }

  /**
   * Remember an `allow_session` decision. An ordinary command is remembered by the commands it
   * runs, in its folder, so other arguments don't ask again (`SessionCommands`); a risky one, and
   * every path, match exactly.
   */
  allowForSession(call: AcpToolState): void {
    this.sessionAllow.add(this.key(call));
    if (call.kind !== "execute") return;
    const command = commandOf(call);
    const dir = workdirOf(call, this.ctx.cwd);
    if (!this.commandRisk(command, dir).risky) this.sessionCommands.remember(command, dir);
  }

  /** What a command risks in its folder: the folder first (#613), then the command itself. */
  private commandRisk(command: string, dir: string) {
    return mostSevere([
      workdirRisk([command], dir, this.ctx),
      classifyCommand(command, { ...this.ctx, dir }),
    ]);
  }

  private shell(call: AcpToolState): AcpPolicyDecision {
    const command = commandOf(call);
    const dir = workdirOf(call, this.ctx.cwd);
    // The folder first (#613), so an ordinary risk Full allows can't hide a run outside the worktree.
    const risk = this.commandRisk(command, dir);
    if (this.isReadOnly || this.planning) {
      if (touchesCodeFactory(risk) && this.isReadOnly) return this.credentialsDenial();
      // Agent sessions (read-only level, or planning) may run the project's checks; roles may not.
      const reason = readOnlyCommandDenial(command, { allowChecks: !this.readOnly });
      if (reason) return { kind: "deny", message: `${this.readOnlyPrefix()}: ${reason}.` };
      if (this.isReadOnly) return ALLOW;
    }
    // Commands allowed for the session by name, with any arguments, when nothing here is risky.
    if (!this.planning && !risk.risky && this.sessionCommands.covers(command, dir)) return ALLOW;
    return this.gate(risk, "command");
  }

  private edit(call: AcpToolState): AcpPolicyDecision {
    if (this.isReadOnly || this.planning) {
      return {
        kind: "deny",
        message: this.planning
          ? "Plan mode: no edits until the plan is approved. Present the plan instead."
          : this.readOnly
            ? "This session is read-only: it cannot edit files. Act through CodeFactory tools instead."
            : "This session has read-only permissions: it cannot edit files, commit or push. Report what you found instead.",
      };
    }
    const paths = pathsOf(call, this.ctx.cwd);
    if (!paths.length) return this.unknown("file_change", "The agent didn't say which file");
    return this.gate(this.firstRisk(paths, classifyWrite), "file_change");
  }

  /** An ask CodeFactory can't judge: refused when read-only, asked under supervised, else allowed. */
  private unknown(action: ApprovalAction, reason: string, call?: AcpToolState): AcpPolicyDecision {
    if (this.isReadOnly) {
      // Named as the agent called it, so a tool that should have been recognised can be told.
      const label = (call?.name ?? call?.title ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
      const tool = label ? `this tool (${label})` : "this tool";
      return { kind: "deny", message: `${this.readOnlyPrefix()}: ${tool} is not allowed.` };
    }
    if (
      this.autonomy === "supervised" ||
      (action === "file_change" && this.autonomy !== "unattended")
    ) {
      return { kind: "ask", action, reason };
    }
    return ALLOW;
  }

  private readOnlyPrefix(): string {
    if (this.planning && !this.isReadOnly) return "Plan mode";
    return this.readOnly ? "This session is read-only" : "This session has read-only permissions";
  }

  private credentialsDenial(): AcpPolicyDecision {
    return {
      kind: "deny",
      message: this.readOnly
        ? "This session is read-only: CodeFactory's own home and credential files are off limits. Act through CodeFactory tools instead."
        : "This session has read-only permissions: CodeFactory's own home and credential files are off limits. Report what you found instead.",
    };
  }

  private firstRisk(
    targets: readonly string[],
    classify: (target: string, ctx: RiskContext) => RiskAssessment,
  ): RiskAssessment {
    return mostSevere(targets.map((target) => classify(target, this.ctx)));
  }

  /** The level's gate, the same as the other providers'. */
  private gate(
    risk: RiskAssessment,
    supervisedAction?: ApprovalAction,
    alwaysRisky = false,
  ): AcpPolicyDecision {
    const codefactory = touchesCodeFactory(risk);
    if (codefactory && this.isReadOnly) return this.credentialsDenial();
    if (this.autonomy === "supervised") {
      if (risk.risky) return { kind: "ask", action: risk.action, reason: risk.reason };
      if (supervisedAction) {
        return {
          kind: "ask",
          action: supervisedAction,
          reason: "Supervised mode: every edit and command needs approval",
        };
      }
      return ALLOW;
    }
    if (!risk.risky) return ALLOW;
    if ((!alwaysRisky || this.autonomy === "unattended") && levelAllows(this.autonomy, risk))
      return ALLOW;
    return { kind: "ask", action: risk.action, reason: risk.reason };
  }

  private key(call: AcpToolState): string {
    const kind = typeof call.kind === "string" ? call.kind : "other";
    if (kind === "execute") {
      return `execute:${workdirOf(call, this.ctx.cwd)}\n${commandOf(call)}`;
    }
    const paths = pathsOf(call, this.ctx.cwd).sort().join("\n");
    return `${kind}:${call.name ?? ""}:${paths || (call.title ?? "")}`;
  }
}
