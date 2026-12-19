/**
 * `codefactory egress-proxy`: the only way out of a restricted Docker sandbox
 * (`docs/remote-runners.md` §5.2 "Restricted network"). It runs in a container of its own, on the
 * sandbox's internal network and on Docker's default bridge, and lets a request through only when
 * its host is on the allow-list: HTTPS as `CONNECT host:port`, plain HTTP as an absolute-form
 * request. Everything else gets a 403 that names the host, and a log line. It chains through an
 * upstream proxy (a corporate one) when given one. No dependency beyond Node's own modules, and
 * no credential: it never sees what flows through a tunnel.
 */
import { createServer, request as httpRequest, type IncomingMessage, type Server } from "node:http";
import { connect, type Socket } from "node:net";
import { parseArgs } from "node:util";
import { sandboxHostAllowed } from "@codefactory/contracts";

export interface EgressProxyOptions {
  /** Host and port to listen on; port 0 picks a free one. */
  host: string;
  port: number;
  /** Allowed hosts: names, or `*.example.com` for every subdomain. */
  allow: readonly string[];
  /** An upstream HTTP proxy every allowed request goes through, as `http://host:port`. */
  upstream?: URL;
  log?: (line: string) => void;
}

/** A `host:port` target, from a CONNECT line or a URL; null when it can't be read. */
export function parseTarget(
  authority: string,
  defaultPort: number,
): { host: string; port: number } | null {
  const match = /^\[?([^\]\s]+?)\]?(?::(\d{1,5}))?$/.exec(authority.trim());
  if (!match?.[1]) return null;
  const port = match[2] === undefined ? defaultPort : Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { host: match[1].toLowerCase(), port };
}

const DENIED_HEADER = "X-CodeFactory-Egress";

function deniedBody(host: string): string {
  return `CodeFactory's sandbox blocked ${host}: it isn't on this project's allow-list. Add it under Project settings > Where sessions run, or switch the network to open.\n`;
}

/** Answer a socket (a CONNECT) with a status line and a short body, then close it. */
function refuseSocket(socket: Socket, status: string, body: string, denied: boolean): void {
  const headers = [
    `HTTP/1.1 ${status}`,
    "Content-Type: text/plain; charset=utf-8",
    `Content-Length: ${Buffer.byteLength(body)}`,
    "Connection: close",
    ...(denied ? [`${DENIED_HEADER}: denied`] : []),
  ];
  socket.end(`${headers.join("\r\n")}\r\n\r\n${body}`);
}

/**
 * Open a TCP connection to `host:port`, directly or through the upstream proxy's own CONNECT.
 * Resolves with a socket ready for the tunnel's bytes.
 */
function openTunnel(target: { host: string; port: number }, upstream?: URL): Promise<Socket> {
  return new Promise((resolve, reject) => {
    if (!upstream) {
      const socket = connect(target.port, target.host, () => resolve(socket));
      socket.once("error", reject);
      return;
    }
    const socket = connect(Number(upstream.port || 80), upstream.hostname, () => {
      const authority = `${target.host}:${target.port}`;
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    let head = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) {
        if (head.length > 16 * 1024) fail(new Error("the upstream proxy's answer was too long"));
        return;
      }
      socket.off("data", onData);
      const status = head.subarray(0, head.indexOf("\r\n")).toString("latin1");
      if (!/^HTTP\/1\.[01] 2\d\d\b/.test(status)) {
        fail(new Error(`the upstream proxy answered ${status}`));
        return;
      }
      const rest = head.subarray(end + 4);
      if (rest.length > 0) socket.unshift(rest);
      resolve(socket);
    };
    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    socket.on("data", onData);
    socket.once("error", fail);
  });
}

/** Start the proxy; resolves once it listens. `address()` on the result gives the port. */
export function startEgressProxy(opts: EgressProxyOptions): Promise<Server> {
  const log = opts.log ?? (() => undefined);
  const allowed = (host: string) => sandboxHostAllowed(host, opts.allow);

  const server = createServer((req, res) => {
    // Plain HTTP through a proxy comes in absolute form: GET http://host/path HTTP/1.1.
    let url: URL;
    try {
      url = new URL(req.url ?? "");
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("This is CodeFactory's sandbox egress proxy; send requests through it as a proxy.\n");
      return;
    }
    if (url.protocol !== "http:") {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`Only http: requests are proxied this way; use CONNECT for ${url.protocol}\n`);
      return;
    }
    const target = parseTarget(url.host, 80);
    if (!target || !allowed(target.host)) {
      const host = target?.host ?? url.host;
      log(`egress: denied ${req.method} http://${host}`);
      res.writeHead(403, {
        "Content-Type": "text/plain; charset=utf-8",
        [DENIED_HEADER]: "denied",
      });
      res.end(deniedBody(host));
      return;
    }
    const headers = { ...req.headers };
    delete headers["proxy-connection"];
    delete headers["proxy-authorization"];
    const forward = opts.upstream
      ? httpRequest({
          host: opts.upstream.hostname,
          port: Number(opts.upstream.port || 80),
          method: req.method,
          path: url.href,
          headers,
        })
      : httpRequest({
          host: target.host,
          port: target.port,
          method: req.method,
          path: `${url.pathname}${url.search}`,
          headers,
        });
    forward.on("response", (upstream: IncomingMessage) => {
      res.writeHead(upstream.statusCode ?? 502, upstream.headers);
      upstream.pipe(res);
    });
    forward.on("error", (error) => {
      log(`egress: ${target.host}: ${error.message}`);
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`CodeFactory's sandbox egress proxy couldn't reach ${target.host}\n`);
    });
    req.pipe(forward);
  });

  server.on("connect", (req: IncomingMessage, client: Socket, head: Buffer) => {
    client.on("error", () => undefined);
    const target = parseTarget(req.url ?? "", 443);
    if (!target) {
      refuseSocket(client, "400 Bad Request", "CONNECT needs host:port\n", false);
      return;
    }
    if (!allowed(target.host)) {
      log(`egress: denied CONNECT ${target.host}:${target.port}`);
      refuseSocket(client, "403 Forbidden", deniedBody(target.host), true);
      return;
    }
    openTunnel(target, opts.upstream).then(
      (upstream) => {
        upstream.on("error", () => client.destroy());
        client.on("error", () => upstream.destroy());
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
      },
      (error: Error) => {
        log(`egress: ${target.host}:${target.port}: ${error.message}`);
        refuseSocket(
          client,
          "502 Bad Gateway",
          `CodeFactory's sandbox egress proxy couldn't reach ${target.host}\n`,
          false,
        );
      },
    );
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.host, () => {
      server.off("error", reject);
      resolve(server);
    });
  });
}

export const EGRESS_USAGE =
  "Usage: codefactory egress-proxy --listen <host:port> --allow <host> [--allow <host> ...] [--upstream http://host:port]";

/** Read `egress-proxy`'s arguments; throws with a usage message when they don't parse. */
export function parseEgressArgs(args: string[]): EgressProxyOptions {
  const { values } = parseArgs({
    args,
    options: {
      listen: { type: "string" },
      allow: { type: "string", multiple: true },
      upstream: { type: "string" },
    },
    allowPositionals: false,
  });
  const listen = parseTarget(values.listen ?? "", 0);
  if (!listen || !values.listen?.includes(":")) throw new Error(EGRESS_USAGE);
  let upstream: URL | undefined;
  if (values.upstream) {
    upstream = new URL(values.upstream);
    if (upstream.protocol !== "http:" || upstream.username || upstream.password) {
      throw new Error(
        "--upstream must be an http:// proxy address without a user name or password",
      );
    }
  }
  return { host: listen.host, port: listen.port, allow: values.allow ?? [], upstream };
}

/** `codefactory egress-proxy ...`: run until the container stops. */
export async function egressProxyCommand(args: string[]): Promise<number> {
  let opts: EgressProxyOptions;
  try {
    opts = parseEgressArgs(args);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  const log = (line: string) => console.log(`[${new Date().toISOString()}] ${line}`);
  const server = await startEgressProxy({ ...opts, log });
  log(
    `egress: listening on ${opts.host}:${opts.port}, allowing ${opts.allow.length} hosts${opts.upstream ? ` through ${opts.upstream.host}` : ""}`,
  );
  await new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        // Open tunnels would keep close() waiting: give them a moment, then go.
        setTimeout(resolve, 2_000).unref();
        server.close(() => resolve());
      });
    }
  });
  return 0;
}
