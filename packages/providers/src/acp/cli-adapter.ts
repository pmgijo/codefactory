import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type {
  GatewayConfig,
  ModelInfo,
  ProviderCapabilities,
  ProviderIssue,
  ProviderStatus,
  SessionOptions,
} from "@codefactory/contracts";
import {
  type ProviderAdapter,
  type ProviderSession,
  ProviderSessionError,
  type RefreshModelsOptions,
} from "../adapter";
import { executableFingerprint, ModelFreshness } from "../freshness";
import { ModelCatalog } from "../models";
import { brokenInstallMessage, lookupForDetect } from "../util/detect-exe";
import type { ResolvedCommand } from "../util/exec";
import { findExecutable, type LocateOptions } from "../util/locate";
import { DEFAULT_MODEL_ID } from "../util/model";
import type { UtilityModel } from "../utility";
import { modelsOf } from "./config";
import { classifyAcpError } from "./errors";
import type { AcpAgentSpec } from "./extensions";
import { AcpUtilityModel } from "./one-shot";
import { startAgent } from "./process";
import type { AcpInitializeResult, AcpSessionSetup } from "./protocol";
import { AcpRpcError, METHOD_NOT_FOUND } from "./rpc";
import { AcpSession } from "./session";
import { openOrLoad } from "./setup";

/** What a login readout says: `loggedIn: null` when it can't be confirmed. */
export interface CliLogin {
  loggedIn: boolean | null;
  authMethod: string | null;
  account: string | null;
  note?: string;
}

/** Everything that differs between agent CLIs that serve ACP on stdio. */
export interface AcpCliConfig {
  id: string;
  displayName: string;
  /** The executable looked up on PATH and in the usual install folders. */
  binary: string;
  /** The arguments that start its ACP server. */
  acpArgs: readonly string[];
  installCommand: string;
  upgradeCommand?: string;
  loginCommand: string;
  /** Oldest supported version, when there is one. */
  minVersion?: string;
  /** Reads the login from the CLI's own files and the environment; never a credential. */
  readLogin(env: NodeJS.ProcessEnv): CliLogin;
  /** Agent, plan and read-only mode ids, when the agent has them. */
  modes: AcpAgentSpec["modes"];
  /** Copies at these paths are not the CLI (an installer shim): never a broken install. */
  ignoreBroken?: (file: string) => boolean;
  /** Extra capability flags the CLI is known to have. */
  capabilities?: Partial<ProviderCapabilities>;
  /**
   * The variables that point this CLI at a model gateway (§7.6). Present exactly when the CLI
   * can be pointed at one: it also turns on `capabilities.gateway`.
   */
  gatewayEnv?: (gateway: GatewayConfig) => Record<string, string>;
}

export interface AcpCliAdapterOptions {
  executable?: ResolvedCommand;
  /** Where to look for the CLI (tests). */
  locate?: LocateOptions;
  probeTimeoutMs?: number;
  startTimeoutMs?: number;
  interruptTimeoutMs?: number;
  /** Environment read for login variables (default `process.env`). */
  env?: NodeJS.ProcessEnv;
}

/**
 * Honest flags (Principle 5): approvals and read-only go through the agent's permission requests,
 * decided by CodeFactory's policy for every call, so autonomy changes apply live. Resume is
 * `session/load`. Not wired up: steering (ACP can't add input to a running prompt), questions,
 * subagents, rollback, fork, reasoning effort and skills. Images follow `initialize`; CodeFactory's
 * own MCP server reaches every agent (through a stdio bridge where it has no HTTP support).
 */
const BASE_CAPABILITIES: ProviderCapabilities = {
  resume: true,
  steer: false,
  interrupt: true,
  approvals: true,
  userQuestions: false,
  subagents: false,
  rollback: false,
  fork: false,
  images: false,
  planMode: false,
  reasoningEffort: false,
  mcp: true,
  skills: false,
  liveAutonomy: true,
  readOnly: true,
  // `session/set_config_option` (or `session/set_model`) changes the model of the open session
  // before its next turn, keeping the conversation.
  liveModel: true,
};

function defaultModel(config: AcpCliConfig): ModelInfo {
  return {
    id: DEFAULT_MODEL_ID,
    label: "Default",
    description: `The model selected in ${config.displayName} (its own setting)`,
    efforts: [],
    isDefault: true,
  };
}

/** A generic agent CLI served over ACP (`<binary> <acpArgs>`), one process per session (§7.2). */
export class AcpCliAdapter implements ProviderAdapter {
  readonly id: string;
  readonly displayName: string;
  private readonly catalog: ModelCatalog;
  private info: AcpInitializeResult | undefined;
  private found: ResolvedCommand | undefined;
  private readonly freshness = new ModelFreshness();
  private discovering: Promise<void> | undefined;

  constructor(
    private readonly config: AcpCliConfig,
    private readonly options: AcpCliAdapterOptions = {},
  ) {
    this.id = config.id;
    this.displayName = config.displayName;
    this.catalog = new ModelCatalog([defaultModel(config)]);
  }

  private async executable(): Promise<ResolvedCommand> {
    if (this.options.executable) return this.options.executable;
    if (this.found) return this.found;
    const lookup = await findExecutable(this.config.binary, {
      ...(this.options.probeTimeoutMs ? { timeoutMs: this.options.probeTimeoutMs } : {}),
      ...(this.config.minVersion ? { minVersion: this.config.minVersion } : {}),
      ...this.options.locate,
    });
    if (!lookup.command) {
      throw new Error(
        `${this.displayName} is not installed (no \`${this.config.binary}\` on PATH)`,
      );
    }
    this.found = lookup.command;
    return this.found;
  }

  capabilities(): ProviderCapabilities {
    const caps = this.info?.agentCapabilities;
    const resolved: ProviderCapabilities = {
      ...BASE_CAPABILITIES,
      ...this.config.capabilities,
      ...(this.config.gatewayEnv ? { gateway: true } : {}),
      ...(caps
        ? {
            resume: caps.loadSession === true,
            images: caps.promptCapabilities?.image === true,
          }
        : {}),
    };
    // The computer-use tools come through CodeFactory's MCP server, so they need MCP.
    return { ...resolved, computerUse: resolved.mcp };
  }

  models(): ModelInfo[] {
    return this.catalog.list();
  }

  onModelsChanged(listener: () => void): () => void {
    return this.catalog.subscribe(listener);
  }

  async detect(): Promise<ProviderStatus> {
    this.found = undefined;
    const { config } = this;
    const status: ProviderStatus = {
      providerId: config.id,
      installed: false,
      version: null,
      executablePath: null,
      loggedIn: null,
      authMethod: null,
      account: null,
      loginExpiresAt: null,
      supported: false,
      issues: [],
      checkedAt: new Date().toISOString(),
    };
    const issues: ProviderIssue[] = [];
    const install = { kind: "install" as const, command: config.installCommand };
    const lookup = await lookupForDetect(config.binary, {
      ...(this.options.executable ? { executable: this.options.executable } : {}),
      ...(this.options.locate ? { locate: this.options.locate } : {}),
      timeoutMs: this.options.probeTimeoutMs ?? 15_000,
      ...(config.minVersion ? { minVersion: config.minVersion } : {}),
    });
    const real = lookup.broken.filter((b) => !config.ignoreBroken?.(b.path));
    const broken = real.length > 0 ? { broken: real } : {};
    const exe = lookup.command;
    if (!exe) {
      issues.push(
        real.length > 0
          ? {
              code: "broken_install",
              message: brokenInstallMessage(config.displayName, real),
              fix: install,
            }
          : {
              code: "not_installed",
              message: `${config.displayName} is not installed (no \`${config.binary}\` on PATH).`,
              fix: install,
            },
      );
      return { ...status, ...broken, issues };
    }
    this.found = exe;
    const login = config.readLogin(this.options.env ?? process.env);
    if (login.loggedIn === false) {
      issues.push({
        code: "not_logged_in",
        message: `${config.displayName} is not signed in.`,
        fix: { kind: "login", command: config.loginCommand },
      });
    } else if (login.loggedIn === null) {
      issues.push({
        code: "detect_failed",
        message: `Could not confirm ${config.displayName}'s login${login.note ? `: ${login.note}` : ""}.`,
        fix: { kind: "login", command: config.loginCommand },
      });
    }
    return {
      ...status,
      ...broken,
      installed: true,
      version: lookup.version,
      executablePath: exe.kind === "node-script" ? exe.script : exe.path,
      supported: true,
      loggedIn: login.loggedIn,
      authMethod: login.authMethod,
      account: login.account,
      issues,
    };
  }

  /**
   * Ask the CLI for its models without a turn: start its ACP server in a scratch folder, open one
   * session (the agent lists its models in the session setup) and close it. No model is called.
   * Never throws: on failure the list stays as it was.
   */
  async refreshModels(opts: RefreshModelsOptions = {}): Promise<void> {
    const exe = await this.executable().catch(() => undefined);
    if (!exe) return;
    if (
      opts.maxAgeMs !== undefined &&
      !this.discovering &&
      this.freshness.isFresh(executableFingerprint(exe), opts.maxAgeMs)
    ) {
      return;
    }
    this.discovering ??= this.discover(exe).finally(() => {
      this.discovering = undefined;
    });
    await this.discovering;
  }

  private async discover(exe: ResolvedCommand): Promise<void> {
    const dir = path.join(tmpdir(), `codefactory-${this.config.id}-models`);
    try {
      mkdirSync(dir, { recursive: true });
    } catch {
      // The probe still runs, in the runner's own folder.
    }
    let started: Awaited<ReturnType<typeof startAgent>> | undefined;
    try {
      started = await startAgent(
        exe,
        {
          onNotification: () => {},
          onRequest: async () => {
            throw new AcpRpcError(METHOD_NOT_FOUND, "not supported");
          },
          onExit: () => {},
        },
        {
          args: this.config.acpArgs,
          label: this.config.displayName,
          cwd: dir,
          timeoutMs: this.options.probeTimeoutMs ?? 20_000,
        },
      );
      const opened = await openOrLoad(started.rpc, {
        cwd: dir,
        mcpServers: [],
        canLoad: false,
        label: this.config.displayName,
      });
      this.onSetup(opened.setup, started.info);
      this.freshness.confirm(executableFingerprint(exe));
    } catch {
      // Not signed in, or the CLI could not start: the list stays as it was.
    } finally {
      await started?.rpc.close().catch(() => undefined);
    }
  }

  /** One-shot calls for the utility model (§7.4), so side jobs go on when Claude can't run. */
  utilityModel(): UtilityModel {
    return new AcpUtilityModel({
      providerId: this.config.id,
      label: this.config.displayName,
      args: this.config.acpArgs,
      executable: () => this.executable(),
      ...(this.config.gatewayEnv ? { gatewayEnv: this.config.gatewayEnv } : {}),
    });
  }

  async openSession(opts: SessionOptions): Promise<ProviderSession> {
    const executable = await this.executable();
    const spec: AcpAgentSpec = {
      label: this.config.displayName,
      args: this.config.acpArgs,
      modes: this.config.modes,
    };
    // A gateway only reaches a CLI that can be pointed at one; its variables go on top of the
    // session's own, and the key never leaves the process environment.
    const { gateway, ...rest } = opts;
    const gatewayEnv = gateway && this.config.gatewayEnv ? this.config.gatewayEnv(gateway) : {};
    const sessionOpts: SessionOptions = {
      ...rest,
      ...(Object.keys(gatewayEnv).length > 0 ? { env: { ...rest.env, ...gatewayEnv } } : {}),
    };
    const session = new AcpSession(sessionOpts, {
      executable,
      spec,
      onSetup: (setup, info) => this.onSetup(setup, info),
      ...(this.options.startTimeoutMs ? { startTimeoutMs: this.options.startTimeoutMs } : {}),
      ...(this.options.interruptTimeoutMs
        ? { interruptTimeoutMs: this.options.interruptTimeoutMs }
        : {}),
    });
    try {
      await session.start();
    } catch (error) {
      await session.close();
      throw this.signInError(error);
    }
    return session;
  }

  /** A session reported its models: they are the account's current list. */
  private onSetup(setup: AcpSessionSetup, info: AcpInitializeResult): void {
    this.info = info;
    const reported = modelsOf(setup);
    if (!reported?.models.length) return;
    const seen = new Set<string>([DEFAULT_MODEL_ID]);
    const models: ModelInfo[] = [defaultModel(this.config)];
    for (const m of reported.models) {
      if (!m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      models.push({
        id: m.id,
        label: m.name || m.id,
        ...(m.description ? { description: m.description } : {}),
        efforts: [],
      });
    }
    this.catalog.set(models);
  }

  private signInError(error: unknown): unknown {
    if (classifyAcpError(error) !== "auth") return error;
    const message = error instanceof Error ? error.message : String(error);
    return new ProviderSessionError(
      "not_logged_in",
      `${this.displayName} is not signed in (${message.replace(/\.$/, "")}). Run \`${this.config.loginCommand}\`.`,
      "auth",
    );
  }
}
