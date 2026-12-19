import { ServiceError } from "../services/errors";

/**
 * The upstream proxy a restricted sandbox's egress proxy chains through
 * (`docs/remote-runners.md` §5.2 "Restricted network"): the HTTP(S) proxy this machine's own
 * environment names, as on a corporate network. A proxy on this machine's loopback is reached
 * from the container as `host.docker.internal`. A proxy URL with a user name or password is
 * refused rather than put into a container's command, where `docker inspect` would show it.
 */

/** The environment variables read, in this order (the first one set wins). */
const PROXY_VARIABLES = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"] as const;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export const PROXY_WITH_CREDENTIALS =
  "This machine's HTTPS proxy needs a user name or password, which CodeFactory won't put into a container's command. Use the open network for this project, or a proxy that needs none";

/**
 * `http://host:port` for the egress proxy's `--upstream`, or undefined when this machine uses no
 * proxy. Throws a `ServiceError` for a proxy it can't use.
 */
export function sandboxUpstreamProxy(env: NodeJS.ProcessEnv): string | undefined {
  const value = PROXY_VARIABLES.map((name) => env[name]?.trim()).find(Boolean);
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value.includes("://") ? value : `http://${value}`);
  } catch {
    throw new ServiceError(
      400,
      "sandbox_proxy_unusable",
      `This machine's proxy setting isn't an address: ${value}`,
    );
  }
  if (url.username || url.password) {
    throw new ServiceError(400, "sandbox_proxy_unusable", PROXY_WITH_CREDENTIALS);
  }
  if (url.protocol !== "http:") {
    throw new ServiceError(
      400,
      "sandbox_proxy_unusable",
      `The egress proxy can only chain through an http:// proxy, and this machine's is ${url.protocol}//${url.host}`,
    );
  }
  const host = LOOPBACK.has(url.hostname) ? "host.docker.internal" : url.hostname;
  return `http://${host}:${url.port || "80"}`;
}
