import {
  type SandboxRef,
  type SandboxSpec,
  sandboxEgressName,
  sandboxNetworkName,
} from "@codefactory/contracts";
import { LABEL, labelFlags, SANDBOX_USER, sandboxLabels } from "./args";
import { hostGatewayArgs } from "./trust-args";

/**
 * The `docker` commands of a restricted sandbox's network (`docs/remote-runners.md` §5.2
 * "Restricted network"): an internal network per sandbox whose only way out is an egress proxy
 * container. Pure, like `args.ts`, and as there nothing secret goes into them.
 */

/** The egress proxy's name on a restricted sandbox's network, and its port. */
export const EGRESS_ALIAS = "egress";
export const EGRESS_PORT = 3128;

/**
 * The environment a restricted sandbox gets: every HTTP(S) client in it (git, npm, Node with
 * `NODE_USE_ENV_PROXY`, the agent CLIs) sends its traffic to the egress proxy, the only way out.
 * Loopback stays direct, for the runner's own link and MCP proxy. Nothing here is secret.
 */
export function restrictedEnv(): string[] {
  const proxy = `http://${EGRESS_ALIAS}:${EGRESS_PORT}`;
  const direct = "localhost,127.0.0.1,::1";
  return [
    `HTTPS_PROXY=${proxy}`,
    `HTTP_PROXY=${proxy}`,
    `https_proxy=${proxy}`,
    `http_proxy=${proxy}`,
    `NO_PROXY=${direct}`,
    `no_proxy=${direct}`,
    "NODE_USE_ENV_PROXY=1",
  ];
}

/**
 * A restricted sandbox's network: `--internal`, so nothing on it reaches anything outside it.
 * Its only members are the sandbox and its egress proxy.
 */
export function networkCreateArgs(
  ref: SandboxRef,
  spec: SandboxSpec,
  install: string,
  version: string,
): string[] {
  return [
    "network",
    "create",
    "--internal",
    ...labelFlags(sandboxLabels(spec, install, version)),
    sandboxNetworkName(ref.container),
  ];
}

/** Remove a restricted sandbox's network (an error when it doesn't exist; callers allow that). */
export function networkRemoveArgs(ref: SandboxRef): string[] {
  return ["network", "rm", sandboxNetworkName(ref.container)];
}

/**
 * Start a restricted sandbox's egress proxy (`codefactory egress-proxy`, from the same image) on
 * Docker's default bridge, so it can reach out. Small limits, a read-only root filesystem, no
 * capabilities, no mount, no published port and nothing secret: its arguments are the allow-list
 * and an upstream proxy without credentials.
 */
export function egressRunArgs(
  ref: SandboxRef,
  spec: SandboxSpec,
  install: string,
  version: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const name = sandboxEgressName(ref.container);
  return [
    "run",
    "--detach",
    "--init",
    "--name",
    name,
    "--hostname",
    name,
    "--user",
    SANDBOX_USER,
    "--cpus",
    "0.5",
    "--memory",
    "128m",
    "--pids-limit",
    "64",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--read-only",
    "--restart",
    "unless-stopped",
    ...hostGatewayArgs(spec.upstreamProxy, platform),
    ...labelFlags([...sandboxLabels(spec, install, version), `${LABEL.role}=egress`]),
    spec.image,
    "codefactory",
    "egress-proxy",
    "--listen",
    `0.0.0.0:${EGRESS_PORT}`,
    ...(spec.allowHosts ?? []).flatMap((host) => ["--allow", host]),
    ...(spec.upstreamProxy ? ["--upstream", spec.upstreamProxy] : []),
  ];
}

/** Put the egress proxy on the sandbox's internal network, where the sandbox finds it as `egress`. */
export function networkConnectArgs(ref: SandboxRef): string[] {
  return [
    "network",
    "connect",
    "--alias",
    EGRESS_ALIAS,
    sandboxNetworkName(ref.container),
    sandboxEgressName(ref.container),
  ];
}

/** Remove a restricted sandbox's egress proxy; `--force` stops it first. */
export function egressRemoveArgs(ref: SandboxRef): string[] {
  return ["rm", "--force", sandboxEgressName(ref.container)];
}

export function egressStartArgs(ref: SandboxRef): string[] {
  return ["start", sandboxEgressName(ref.container)];
}

export function egressStopArgs(ref: SandboxRef): string[] {
  return ["stop", "--time", "5", sandboxEgressName(ref.container)];
}
