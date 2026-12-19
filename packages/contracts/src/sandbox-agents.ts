import { z } from "zod";
import { SandboxCheckStep } from "./sandbox-trust";

/**
 * Agents in Docker sandboxes through the company's model gateway (`docs/remote-runners.md` §14,
 * "Through a gateway"). No sign-in is copied into a container: each session gets the gateway's
 * address and key over the runner link, as on this machine, and the gateway enforces budgets.
 * Found by itself from this machine: CodeFactory's own gateway settings, else the gateway the
 * user's Claude Code settings point at. Behind its own switch (`Settings.sandboxes.agents`) as
 * well as the sandbox kill switch.
 */

/** Where a sandbox finds the agents volume (read-only): Claude Code and its SDK. */
export const SANDBOX_AGENTS_MOUNT = "/opt/agents";
/** The SDK's folder in the volume, the sandbox runner's `--deps`. */
export const SANDBOX_AGENTS_DEPS = `${SANDBOX_AGENTS_MOUNT}/deps`;
/** The volume's executables (`claude`), first on a sandbox's `PATH`. */
export const SANDBOX_AGENTS_BIN = `${SANDBOX_AGENTS_MOUNT}/node_modules/.bin`;
/** Claude Code's npm package, installed into the volume by the setup step. */
export const SANDBOX_AGENTS_CLAUDE_PACKAGE = "@anthropic-ai/claude-code";

/** Where the gateway sandboxes use was found. */
export const SandboxGatewaySource = z.enum(["codefactory", "claude-settings"]);
export type SandboxGatewaySource = z.infer<typeof SandboxGatewaySource>;

/**
 * `GET /api/execution/sandbox-agents`: what was found on this machine, without any secret, and
 * whether the setup step has run. `problem` says why agents can't run in sandboxes yet.
 */
export const SandboxAgentsStatus = z.object({
  enabled: z.boolean(),
  source: SandboxGatewaySource.nullable(),
  /** The gateway's address (no key, no headers). */
  endpoint: z.string().nullable(),
  providerSlug: z.string().nullable(),
  model: z.string().nullable(),
  /** Hosts added to restricted sandboxes' allow-list for it. */
  hosts: z.array(z.string()),
  /** The agents volume exists for this CodeFactory version. */
  installed: z.boolean(),
  problem: z.string().nullable(),
});
export type SandboxAgentsStatus = z.infer<typeof SandboxAgentsStatus>;

/** `POST /api/execution/sandbox-agents/setup`: install Claude Code into the agents volume, then check the gateway from a container. */
export const SandboxAgentsSetupResponse = z.object({
  status: SandboxAgentsStatus,
  ok: z.boolean(),
  steps: z.array(SandboxCheckStep),
});
export type SandboxAgentsSetupResponse = z.infer<typeof SandboxAgentsSetupResponse>;
