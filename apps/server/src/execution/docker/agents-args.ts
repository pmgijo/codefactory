import {
  SANDBOX_AGENTS_BIN,
  SANDBOX_AGENTS_CLAUDE_PACKAGE,
  SANDBOX_AGENTS_DEPS,
  SANDBOX_AGENTS_MOUNT,
} from "@codefactory/contracts";
import { CLAUDE_SDK_PACKAGE, CLAUDE_SDK_VERSION } from "@codefactory/providers";
import { LABEL } from "./args";
import { hostGatewayArgs, trustArgs } from "./trust-args";

/**
 * `docker` arguments for agents in sandboxes (`docs/remote-runners.md` §14, "Through a
 * gateway"): one volume per CodeFactory version holding Claude Code and its SDK, installed once by
 * the setup step and mounted read-only into each sandbox. No key or sign-in is ever in it; a
 * session's gateway key reaches its container over the runner link only.
 */

/** The agents volume of a CodeFactory version. */
export function agentsVolumeName(version: string): string {
  return `codefactory-agents-${version.replace(/[^a-zA-Z0-9_.-]/g, "-")}`;
}

/** The `PATH` a sandbox with agents gets: the volume's executables first. */
export const AGENTS_PATH = `${SANDBOX_AGENTS_BIN}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`;

/** Mount the agents volume read-only and put its executables on `PATH`. */
export function agentsMountArgs(volume: string | undefined): string[] {
  if (!volume) return [];
  return [
    "--mount",
    `type=volume,source=${volume},target=${SANDBOX_AGENTS_MOUNT},readonly`,
    "--env",
    `PATH=${AGENTS_PATH}`,
  ];
}

export function agentsVolumeCreateArgs(volume: string, install: string, version: string): string[] {
  return [
    "volume",
    "create",
    "--label",
    `${LABEL.install}=${install}`,
    "--label",
    `${LABEL.version}=${version}`,
    "--label",
    `${LABEL.role}=agents`,
    volume,
  ];
}

export function agentsVolumeInspectArgs(volume: string): string[] {
  return ["volume", "inspect", volume];
}

export function agentsVolumeRemoveArgs(volume: string): string[] {
  return ["volume", "rm", "--force", volume];
}

/** The install, as one shell line: Claude Code, then the tested SDK, then Claude Code's version. */
export function agentsInstallScript(): string {
  const npm = "npm install --no-audit --no-fund --loglevel=error";
  return [
    `${npm} --prefix ${SANDBOX_AGENTS_MOUNT} ${SANDBOX_AGENTS_CLAUDE_PACKAGE}`,
    `${npm} --omit=optional --prefix ${SANDBOX_AGENTS_DEPS} ${CLAUDE_SDK_PACKAGE}@${CLAUDE_SDK_VERSION}`,
    `${SANDBOX_AGENTS_BIN}/claude --version`,
  ].join(" && ");
}

/**
 * A throwaway container that installs into the agents volume from npm, through the proxy and with
 * the trusted certificates. It runs as root because the new volume is root's; it has no other
 * mount and no capability, and nothing secret.
 */
export function agentsInstallArgs(
  image: string,
  volume: string,
  opts: { proxy?: string; trustDir?: string; platform: NodeJS.Platform },
): string[] {
  const proxyEnv = opts.proxy
    ? [`HTTPS_PROXY=${opts.proxy}`, `HTTP_PROXY=${opts.proxy}`, "NODE_USE_ENV_PROXY=1"]
    : [];
  return [
    "run",
    "--rm",
    "--user",
    "root",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--mount",
    `type=volume,source=${volume},target=${SANDBOX_AGENTS_MOUNT}`,
    ...hostGatewayArgs(opts.proxy, opts.platform),
    ...proxyEnv.flatMap((pair) => ["--env", pair]),
    ...trustArgs(opts.trustDir),
    image,
    "sh",
    "-c",
    agentsInstallScript(),
  ];
}
