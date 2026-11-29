import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { isLoopbackAddress, normalizeAddress } from "./loopback";
import { tokensEqual } from "./token";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** Files a browser fetches without cookies to install the app (manifest, icons). */
const PWA_FILES = new Set([
  "/manifest.webmanifest",
  "/favicon.svg",
  "/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/maskable-192.png",
  "/icons/maskable-512.png",
]);

export interface SecurityOptions {
  /** The per-install token. */
  token: string;
  /** Cookie name; includes the port so side-by-side installs don't clash (cookies ignore ports). */
  cookieName: () => string;
  /** Exact origins allowed to call the API (scheme://host:port). */
  allowedOrigins: () => ReadonlySet<string>;
  /** Paths reachable without a token (still subject to Host/Origin checks). */
  publicPaths?: ReadonlySet<string>;
}

/** Hostname part of a Host header (`127.0.0.1:4317` -> `127.0.0.1`, `[::1]:80` -> `[::1]`). */
export function hostnameOf(host: string): string {
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
  const colon = host.lastIndexOf(":");
  return colon === -1 ? host : host.slice(0, colon);
}

/** Origins for a server listening on `port`. */
export function loopbackOrigins(port: number): string[] {
  return [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`];
}

/**
 * The connection's peer address, from the socket itself. Headers such as `X-Forwarded-For`
 * are never consulted, so they can't make a request look local. Unknown counts as remote.
 */
export function peerAddress(c: Context): string {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return normalizeAddress(env?.incoming?.socket?.remoteAddress);
}

/** Headers a reverse proxy adds; a browser on this machine never sends them itself. */
const FORWARDING_HEADERS = [
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "forwarded",
  "x-real-ip",
];

/** Did a proxy forward this request (it carries any of the proxy's forwarding headers)? */
function forwardedByProxy(c: Context): boolean {
  return FORWARDING_HEADERS.some((name) => c.req.header(name) !== undefined);
}

/**
 * Request checks (§15). The server listens on 127.0.0.1 only; these are a second line:
 * 1. The peer must be this machine. Anything else is refused, whatever it sends.
 * 2. A request a proxy forwarded is refused: a proxy on this machine would make its own
 *    clients look local, and CodeFactory is not meant to be put behind one.
 * 3. `Host` must be a loopback name (blocks DNS rebinding).
 * 4. `Origin`, when present, must be one of ours (blocks other websites, including other
 *    ports on the same host, which count as same-site for cookies, and `null`).
 * 5. The install token must come via `Authorization: Bearer`, the HttpOnly cookie, or
 *    `?token=` (exchanged for the cookie and stripped from the URL with a redirect).
 */
export function securityMiddleware(opts: SecurityOptions): MiddlewareHandler {
  return async (c, next) => {
    if (!isLoopbackAddress(peerAddress(c))) return c.text("Forbidden", 403);
    if (forwardedByProxy(c)) return c.text("Forbidden host", 403);

    const host = c.req.header("host");
    const hostName = host ? hostnameOf(host).toLowerCase() : "";
    if (!host || !LOOPBACK_HOSTS.has(hostName)) return c.text("Forbidden host", 403);

    const origin = c.req.header("origin");
    if (origin && !opts.allowedOrigins().has(origin)) return c.text("Forbidden origin", 403);

    if (opts.publicPaths?.has(c.req.path) || PWA_FILES.has(c.req.path)) return next();

    const queryToken = c.req.query("token");
    if (queryToken !== undefined) {
      if (!tokensEqual(queryToken, opts.token)) return c.text("Invalid token", 401);
      setCookie(c, opts.cookieName(), opts.token, {
        httpOnly: true,
        sameSite: "Strict",
        path: "/",
      });
      if (c.req.method === "GET" && !c.req.path.startsWith("/api/") && c.req.path !== "/ws") {
        const url = new URL(c.req.url);
        url.searchParams.delete("token");
        return c.redirect(`${url.pathname}${url.search}${url.hash}`, 302);
      }
      return next();
    }

    const auth = c.req.header("authorization");
    const bearer = auth?.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : undefined;
    if (
      tokensEqual(bearer, opts.token) ||
      tokensEqual(getCookie(c, opts.cookieName()), opts.token)
    ) {
      return next();
    }

    if (c.req.header("accept")?.includes("text/html")) {
      return c.html(UNAUTHORIZED_PAGE, 401);
    }
    return c.json({ error: { code: "unauthorized", message: "Missing or invalid token" } }, 401);
  };
}

const UNAUTHORIZED_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>CodeFactory</title>
<style>body{font-family:system-ui,sans-serif;background:#0b0d10;color:#e6e8eb;display:grid;place-items:center;height:100vh;margin:0}
main{max-width:28rem;text-align:center}code{background:#1b1f24;padding:.15rem .4rem;border-radius:.3rem}</style></head>
<body><main><h1>CodeFactory is locked</h1><p>Open CodeFactory with <code>npx codefactory</code> to get an authenticated link.</p></main></body></html>`;
