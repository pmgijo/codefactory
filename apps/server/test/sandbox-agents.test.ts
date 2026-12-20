import {
  SANDBOX_AGENTS_DEPS,
  SANDBOX_AGENTS_MOUNT,
  type SandboxSpec,
  sandboxRefFor,
} from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { detectGateway, gatewayFromClaudeSettings } from "../src/execution/agents/detect";
import { type AgentsDocker, SandboxAgentsService } from "../src/execution/agents/service";
import { sandboxGateway } from "../src/execution/agents/session-gateway";
import { agentsInstallArgs, agentsInstallScript } from "../src/execution/docker/agents-args";
import { runArgs } from "../src/execution/docker/args";

/** Agents in Docker sandboxes through the model gateway (`docs/remote-runners.md` §14). */

const CLAUDE_SETTINGS = {
  apiKeyHelper: undefined,
  env: {
    ANTHROPIC_BASE_URL: "https://gateway.example.com/v1",
    ANTHROPIC_CUSTOM_HEADERS: "x-portkey-api-key: pk-secret\nx-portkey-provider: @bedrock-prod",
    ANTHROPIC_MODEL: "example-sonnet",
    CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1",
    SOMETHING_ELSE: "kept out",
  },
};
const NO_GATEWAY = {
  enabled: false,
  kind: "portkey" as const,
  url: "",
  providerSlug: "",
  model: "",
};

describe("finding the gateway on this machine", () => {
  it("takes Claude Code's model-routing variables, and nothing else", () => {
    const found = gatewayFromClaudeSettings(CLAUDE_SETTINGS);
    expect("problem" in found).toBe(false);
    if ("problem" in found) return;
    expect(found.source).toBe("claude-settings");
    expect(found.hosts).toEqual(["gateway.example.com"]);
    expect(found.config.apiKey).toBe("pk-secret");
    expect(found.config.claudeEnv).toEqual({
      ANTHROPIC_BASE_URL: "https://gateway.example.com/v1",
      ANTHROPIC_CUSTOM_HEADERS: "x-portkey-api-key: pk-secret\nx-portkey-provider: @bedrock-prod",
      ANTHROPIC_MODEL: "example-sonnet",
      CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1",
    });
  });

  it("says why when there is no usable gateway", () => {
    expect(gatewayFromClaudeSettings(null)).toEqual({
      problem: expect.stringMatching(/don't point at a model gateway/),
    });
    expect(
      gatewayFromClaudeSettings({
        apiKeyHelper: "get-key.sh",
        env: { ANTHROPIC_BASE_URL: "https://gateway.example.com" },
      }),
    ).toEqual({ problem: expect.stringMatching(/helper command/) });
  });

  it("prefers CodeFactory's own gateway settings when they are complete", async () => {
    const found = await detectGateway({
      gateway: { ...NO_GATEWAY, enabled: true, url: "https://pk.example.org", model: "m" },
      gatewayKey: async () => "cf-key",
      claudeSettings: () => CLAUDE_SETTINGS,
    });
    expect(found).toMatchObject({ source: "codefactory", hosts: ["pk.example.org"] });
    const fallback = await detectGateway({
      gateway: { ...NO_GATEWAY, enabled: true, url: "https://pk.example.org" },
      gatewayKey: async () => null,
      claudeSettings: () => CLAUDE_SETTINGS,
    });
    expect(fallback).toMatchObject({ source: "claude-settings" });
  });
});

describe("the agents volume in a sandbox", () => {
  const ref = sandboxRefFor("codefactory-abc");
  const spec: SandboxSpec = {
    recordId: "abc",
    sessionId: "s1",
    projectId: "p1",
    image: "codefactory-runner:1.0.0",
    cpus: 2,
    memoryMb: 4096,
    fake: false,
  };
  it("mounts read-only, puts claude on PATH and loads the built-in providers", () => {
    const plain = runArgs(ref, spec, "inst01", "1.0.0");
    expect(plain).toContain("--no-builtin");
    const args = runArgs(
      ref,
      { ...spec, agentsVolume: "codefactory-agents-1.0.0" },
      "inst01",
      "1.0.0",
    );
    expect(args).toContain(
      `type=volume,source=codefactory-agents-1.0.0,target=${SANDBOX_AGENTS_MOUNT},readonly`,
    );
    expect(args.find((a) => a.startsWith("PATH="))).toMatch(
      /^PATH=\/opt\/agents\/node_modules\/\.bin:/,
    );
    expect(args).not.toContain("--no-builtin");
    expect(args.slice(-2)).toEqual(["--deps", SANDBOX_AGENTS_DEPS]);
    // No key anywhere in a container's command.
    expect(args.join(" ")).not.toMatch(/ANTHROPIC|api-key/i);
  });

  it("installs through the proxy with the trusted certificates", () => {
    const args = agentsInstallArgs("img", "vol", {
      proxy: "http://host.docker.internal:3128",
      trustDir: "/home/me/.codefactory/sandbox-trust",
      platform: "win32",
    });
    expect(args).toContain("HTTPS_PROXY=http://host.docker.internal:3128");
    expect(args.some((a) => a.startsWith("NODE_EXTRA_CA_CERTS="))).toBe(true);
    expect(agentsInstallScript()).toMatch(/@anthropic-ai\/claude-code .*claude-agent-sdk@\d/);
  });
});

describe("placing an agent session", () => {
  function service(opts: { agents: boolean; installed: boolean }) {
    const docker: AgentsDocker = {
      agentsVolume: () => "codefactory-agents-1.0.0",
      agentsInstalled: async () => opts.installed,
      installAgents: async () => ({ code: 0, stdout: "2.1.0 (Claude Code)\n", stderr: "" }),
      checkHttps: async () => ({ code: 0, stdout: "HTTP 404\n", stderr: "" }),
    } as unknown as AgentsDocker;
    return new SandboxAgentsService({
      settings: () => ({
        sandboxes: {
          enabled: true,
          proxy: null,
          agents: opts.agents,
          warmPool: false,
          warmPoolSize: 2,
        },
        gateway: NO_GATEWAY,
      }),
      gatewayKey: async () => null,
      claudeSettings: () => CLAUDE_SETTINGS,
      docker,
    });
  }
  const claude = { capabilities: { gateway: true } } as never;
  const copilot = { capabilities: {} } as never;

  it("needs its switch, a gateway-capable agent and setup", async () => {
    expect(await service({ agents: false, installed: true }).placement(claude)).toBeUndefined();
    expect(await service({ agents: true, installed: false }).placement(claude)).toBeUndefined();
    expect(await service({ agents: true, installed: true }).placement(copilot)).toBeUndefined();
    expect(await service({ agents: true, installed: true }).placement(claude)).toEqual({
      volume: "codefactory-agents-1.0.0",
      hosts: ["gateway.example.com"],
    });
    expect(await service({ agents: false, installed: true }).gateway()).toBeUndefined();
  });

  it("sets up in one step and reports what it found, without the key", async () => {
    const res = await service({ agents: true, installed: false }).setup();
    expect(res.steps.map((s) => [s.name, s.ok])).toEqual([
      ["Gateway", true],
      ["Install", true],
      ["Reach the gateway", true],
    ]);
    expect(JSON.stringify(res)).not.toContain("pk-secret");
    await expect(service({ agents: false, installed: false }).setup()).rejects.toMatchObject({
      code: "sandbox_agents_disabled",
    });
  });
});

describe("which sessions get the gateway found on this machine", () => {
  const found = { kind: "portkey" as const, url: "https://gw.example.com", apiKey: "k" };
  const claude = [{ id: "claude", capabilities: { gateway: true } }] as unknown as Parameters<
    typeof sandboxGateway
  >[1];
  function sandboxes(enabled: boolean, inSandbox: boolean) {
    let reads = 0;
    const s = {
      agents: {
        enabled: () => enabled,
        gateway: async () => {
          reads += 1;
          return found;
        },
      },
      recordFor: () => (inSandbox ? { runnerId: "r1" } : undefined),
    } as unknown as Parameters<typeof sandboxGateway>[0];
    return { s, reads: () => reads };
  }
  const session = { provider: "claude", runnerId: "r1" };

  it("gives it to a sandbox session while Agents in sandboxes is on", async () => {
    const { s } = sandboxes(true, true);
    expect(await sandboxGateway(s, claude, session)).toEqual(found);
  });

  it("reads nothing while the switch is off", async () => {
    const { s, reads } = sandboxes(false, true);
    expect(await sandboxGateway(s, claude, session)).toBeUndefined();
    expect(reads()).toBe(0);
  });

  it("leaves a session on this machine or another runner on its own sign-in", async () => {
    const { s, reads } = sandboxes(true, false);
    expect(await sandboxGateway(s, claude, session)).toBeUndefined();
    expect(reads()).toBe(0);
  });
});
