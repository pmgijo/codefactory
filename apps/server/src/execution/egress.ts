import { connect } from "node:net";
import { ServiceError } from "../services/errors";

/**
 * The upstream proxy restricted sandboxes reach out through (`docs/remote-runners.md` §5.2
 * "Restricted network" and "Corporate proxy"): the one in the settings, else the HTTP(S) proxy
 * this machine's own environment names, else on Windows a local proxy on `127.0.0.1:3128` (the
 * usual port of a local corporate authentication proxy) when something listens there. A proxy on
 * this machine's loopback is reached from a container as `host.docker.internal`. A proxy URL with
 * a user name or password is refused rather than put into a container's command, where
 * `docker inspect` would show it.
 */

/** The environment variables read, in this order (the first one set wins). */
const PROXY_VARIABLES = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"] as const;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** Where a Windows machine's local corporate proxy usually listens. */
export const WINDOWS_DEFAULT_PROXY = "http://127.0.0.1:3128";

export const PROXY_WITH_CREDENTIALS =
  "This machine's HTTPS proxy needs a user name or password, which CodeFactory won't put into a container's command. Use the open network for this project, or a proxy that needs none";

/** An upstream proxy, as this machine reaches it and as a container does. */
export interface SandboxProxy {
  /** `http://host:port` from this machine. */
  host: string;
  /** `http://host:port` from a container (loopback becomes `host.docker.internal`). */
  container: string;
  source: "setting" | "environment" | "default";
}

/** Parse a proxy address; throws a `ServiceError` for one a sandbox can't use. */
export function parseProxy(value: string, source: SandboxProxy["source"]): SandboxProxy {
  const where = source === "setting" ? "The sandbox proxy setting" : "This machine's proxy setting";
  let url: URL;
  try {
    url = new URL(value.includes("://") ? value : `http://${value}`);
  } catch {
    throw new ServiceError(400, "sandbox_proxy_unusable", `${where} isn't an address: ${value}`);
  }
  if (url.username || url.password) {
    throw new ServiceError(400, "sandbox_proxy_unusable", PROXY_WITH_CREDENTIALS);
  }
  if (url.protocol !== "http:") {
    throw new ServiceError(
      400,
      "sandbox_proxy_unusable",
      `The egress proxy can only chain through an http:// proxy, and ${where.toLowerCase()} is ${url.protocol}//${url.host}`,
    );
  }
  const port = url.port || "80";
  const host = LOOPBACK.has(url.hostname) ? "host.docker.internal" : url.hostname;
  return { host: `http://${url.hostname}:${port}`, container: `http://${host}:${port}`, source };
}

/**
 * The container-side `http://host:port` for the egress proxy's `--upstream`, from this
 * machine's environment alone, or undefined when it names no proxy.
 */
export function sandboxUpstreamProxy(env: NodeJS.ProcessEnv): string | undefined {
  const value = PROXY_VARIABLES.map((name) => env[name]?.trim()).find(Boolean);
  return value ? parseProxy(value, "environment").container : undefined;
}

export interface ResolveProxyOptions {
  /** `Settings.sandboxes.proxy`. */
  setting: string | null;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  /** Whether something accepts connections there (default: a quick TCP probe). */
  listening?: (host: string, port: number) => Promise<boolean>;
}

/** The upstream proxy sandboxes use, or undefined when there is none. */
export async function resolveSandboxProxy(
  opts: ResolveProxyOptions,
): Promise<SandboxProxy | undefined> {
  if (opts.setting?.trim()) return parseProxy(opts.setting.trim(), "setting");
  const value = PROXY_VARIABLES.map((name) => opts.env[name]?.trim()).find(Boolean);
  if (value) return parseProxy(value, "environment");
  if (opts.platform !== "win32") return undefined;
  const probe = opts.listening ?? tcpListening;
  return (await probe("127.0.0.1", 3128))
    ? parseProxy(WINDOWS_DEFAULT_PROXY, "default")
    : undefined;
}

/** Whether a TCP connection to `host:port` opens within a second. */
export function tcpListening(host: string, port: number, timeoutMs = 1000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}
