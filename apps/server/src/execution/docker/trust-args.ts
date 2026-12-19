import { SANDBOX_TRUST_MOUNT, sandboxTrustEnv } from "@codefactory/contracts";

/**
 * `docker` arguments for corporate networks (`docs/remote-runners.md` §5.2 "Corporate proxy"):
 * the trusted certificates mounted into a container, `host.docker.internal` where Docker doesn't
 * provide it, and the HTTPS check. Pure, like `args.ts`; nothing secret goes into them.
 */

/** Mount the trusted certificates read-only and point the container's tools at them. */
export function trustArgs(dir: string | undefined): string[] {
  if (!dir) return [];
  return [
    "--mount",
    `type=bind,source=${dir},target=${SANDBOX_TRUST_MOUNT},readonly`,
    ...sandboxTrustEnv().flatMap((pair) => ["--env", pair]),
  ];
}

/**
 * Docker Desktop (Windows, macOS) gives containers `host.docker.internal`; Docker Engine on Linux
 * needs it added, so a proxy on this machine's loopback is reachable.
 */
export function hostGatewayArgs(proxy: string | undefined, platform: NodeJS.Platform): string[] {
  return platform === "linux" && proxy?.includes("host.docker.internal")
    ? ["--add-host", "host.docker.internal:host-gateway"]
    : [];
}

/**
 * What the check runs in the container: one HTTPS request with Node, through the proxy when the
 * environment names one. Prints `HTTP <status>`, or `ERROR <code> <message>` and exits 1.
 */
export const HTTPS_CHECK_SCRIPT = `fetch(process.argv[1],{method:"HEAD",signal:AbortSignal.timeout(20000)}).then(r=>console.log("HTTP "+r.status),e=>{const c=e.cause||e;console.log("ERROR "+(c.code||"")+" "+(c.message||e.message));process.exit(1)})`;

/** A throwaway container that runs the HTTPS check, as a sandbox would make the request. */
export function httpsCheckArgs(
  image: string,
  opts: { url: string; proxy?: string; trustDir?: string; platform: NodeJS.Platform },
): string[] {
  const proxyEnv = opts.proxy
    ? [`HTTPS_PROXY=${opts.proxy}`, `HTTP_PROXY=${opts.proxy}`, "NODE_USE_ENV_PROXY=1"]
    : [];
  return [
    "run",
    "--rm",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    ...hostGatewayArgs(opts.proxy, opts.platform),
    ...proxyEnv.flatMap((pair) => ["--env", pair]),
    ...trustArgs(opts.trustDir),
    image,
    "node",
    "-e",
    HTTPS_CHECK_SCRIPT,
    opts.url,
  ];
}
