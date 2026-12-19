import type {
  GatewayConfig,
  ProviderInfo,
  SandboxAgentsSetupResponse,
  SandboxAgentsStatus,
  SandboxCheckStep,
  Settings,
} from "@codefactory/contracts";
import { conflict } from "../../services/errors";
import type { ExecResult } from "../../services/exec";
import type { SandboxTrustService } from "../trust/service";
import { detectGateway, type FoundGateway } from "./detect";

/**
 * Agents in Docker sandboxes through the company's model gateway (`docs/remote-runners.md` §14,
 * "Through a gateway"). Two switches: the sandbox kill switch and "Agents in sandboxes"
 * (`Settings.sandboxes.agents`, off by default). With both on, the gateway found on this machine
 * (`detect.ts`) and the agents volume installed by the one setup step, a session whose provider
 * can use a gateway (Claude Code) runs in a container: the container reaches the gateway's hosts
 * (added to a restricted sandbox's allow-list), and each session gets the gateway's address and
 * key over the runner link at its start, never in the image, a volume or a command.
 */

/** What the Docker backend does for agents. */
export interface AgentsDocker {
  agentsVolume(): string;
  agentsInstalled(): Promise<boolean>;
  installAgents(opts: { proxy?: string; trustDir?: string }): Promise<ExecResult>;
  checkHttps(opts: { url: string; proxy?: string; trustDir?: string }): Promise<ExecResult>;
}

export interface SandboxAgentsDeps {
  settings: () => Pick<Settings, "sandboxes" | "gateway">;
  gatewayKey: () => Promise<string | null>;
  claudeSettings: () => unknown;
  docker?: AgentsDocker | undefined;
  trust?: SandboxTrustService | undefined;
}

/** What a sandbox for an agent session gets: the volume and the hosts its gateway needs. */
export interface AgentPlacement {
  volume: string;
  hosts: string[];
}

export class SandboxAgentsService {
  constructor(private readonly deps: SandboxAgentsDeps) {}

  /** Both switches on. */
  enabled(): boolean {
    const s = this.deps.settings().sandboxes;
    return s.enabled && s.agents;
  }

  private detect(): Promise<FoundGateway | { problem: string }> {
    return detectGateway({
      gateway: this.deps.settings().gateway,
      gatewayKey: this.deps.gatewayKey,
      claudeSettings: this.deps.claudeSettings,
    });
  }

  /** What was found, with no secret in it. */
  async status(): Promise<SandboxAgentsStatus> {
    const found = await this.detect();
    const installed = (await this.deps.docker?.agentsInstalled().catch(() => false)) ?? false;
    const base = { enabled: this.enabled(), installed };
    if ("problem" in found) {
      return {
        ...base,
        source: null,
        endpoint: null,
        providerSlug: null,
        model: null,
        hosts: [],
        problem: found.problem,
      };
    }
    const problem = !this.deps.docker
      ? "Docker isn't available here"
      : !installed
        ? "Run Set up once to install Claude Code for sandboxes"
        : null;
    return {
      ...base,
      source: found.source,
      endpoint: found.config.url,
      providerSlug: found.config.providerSlug ?? null,
      model: found.config.model ?? null,
      hosts: found.hosts,
      problem,
    };
  }

  /**
   * Where a session of `provider` may run in a container through the gateway: undefined when
   * agents are off, the provider can't use a gateway, no gateway is found or setup hasn't run.
   */
  async placement(
    provider: Pick<ProviderInfo, "capabilities"> | undefined,
  ): Promise<AgentPlacement | undefined> {
    if (!this.enabled() || !provider?.capabilities.gateway || !this.deps.docker) return undefined;
    const found = await this.detect();
    if ("problem" in found) return undefined;
    if (!(await this.deps.docker.agentsInstalled().catch(() => false))) return undefined;
    return { volume: this.deps.docker.agentsVolume(), hosts: found.hosts };
  }

  /** The gateway a sandbox session starts with; read at each start, so changes reach the next. */
  async gateway(): Promise<GatewayConfig | undefined> {
    if (!this.enabled()) return undefined;
    const found = await this.detect();
    return "problem" in found ? undefined : found.config;
  }

  /**
   * The one setup step: install Claude Code into the agents volume through the proxy with the
   * trusted certificates, then check that a container reaches the gateway.
   */
  async setup(): Promise<SandboxAgentsSetupResponse> {
    if (!this.enabled()) {
      throw conflict(
        "Agents in sandboxes is off: turn it on under Settings > Docker sandboxes first",
        "sandbox_agents_disabled",
      );
    }
    const docker = this.deps.docker;
    const steps: SandboxCheckStep[] = [];
    const found = await this.detect();
    if ("problem" in found) {
      steps.push({ name: "Gateway", ok: false, detail: found.problem });
      return { status: await this.status(), ok: false, steps };
    }
    steps.push({
      name: "Gateway",
      ok: true,
      detail: `${found.config.url}, from ${found.source === "codefactory" ? "CodeFactory's model gateway settings" : "Claude Code's settings on this machine"}.`,
    });
    if (!docker) {
      steps.push({
        name: "Install",
        ok: false,
        detail: "Docker isn't available here.",
        fix: "Start Docker Desktop, then set up again.",
      });
      return { status: await this.status(), ok: false, steps };
    }
    const proxy = (await this.deps.trust?.proxy())?.container;
    const trustDir = this.deps.trust?.mountDir();
    const net = { ...(proxy ? { proxy } : {}), ...(trustDir ? { trustDir } : {}) };
    const install = await docker.installAgents(net).catch((error: unknown) => ({
      code: 1,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
    }));
    const version = install.stdout.trim().split("\n").at(-1) ?? "";
    steps.push(
      install.code === 0
        ? { name: "Install", ok: true, detail: `Claude Code ${version} is ready for sandboxes.` }
        : {
            name: "Install",
            ok: false,
            detail: `Installing Claude Code failed: ${lastLine(install.stderr || install.stdout)}`,
            fix: /SELF_SIGNED|self[- ]signed|local issuer|CERT_/i.test(install.stderr)
              ? "The proxy inspects HTTPS: capture and trust the corporate certificates first."
              : "Run Check sandbox network to see what blocks containers, then set up again.",
          },
    );
    if (install.code === 0) {
      const reach = await docker
        .checkHttps({ url: found.config.url, ...net })
        .catch(() => ({ code: 1, stdout: "", stderr: "" }));
      const line = reach.stdout
        .split("\n")
        .find((l) => /^(HTTP|ERROR) /.test(l.trim()))
        ?.trim();
      steps.push(
        line?.startsWith("HTTP ")
          ? {
              name: "Reach the gateway",
              ok: true,
              detail: `A container reached ${found.config.url} (${line}).`,
            }
          : {
              name: "Reach the gateway",
              ok: false,
              detail: `A container couldn't reach ${found.config.url}: ${line?.slice(6) ?? lastLine(reach.stderr)}`,
              fix: "Run Check sandbox network; restricted sandboxes are allowed the gateway's hosts automatically.",
            },
      );
    }
    return { status: await this.status(), ok: steps.every((s) => s.ok), steps };
  }
}

function lastLine(text: string): string {
  return text.trim().split("\n").filter(Boolean).at(-1) ?? "no output";
}
