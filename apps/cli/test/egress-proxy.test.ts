import { createServer as createHttpServer, type Server } from "node:http";
import { type AddressInfo, connect, createServer as createTcpServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { parseEgressArgs, parseTarget, startEgressProxy } from "../src/egress-proxy";

/**
 * The restricted sandbox's egress proxy (`docs/remote-runners.md` §5.2): it lets through only
 * hosts on the allow-list, for CONNECT tunnels and plain HTTP, directly or through an upstream
 * proxy. Run on loopback, with `localhost` standing in for an allowed host.
 */

const servers: Array<{ close: (cb: () => void) => void }> = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
});

const portOf = (server: { address: () => unknown }) => (server.address() as AddressInfo).port;

/** A TCP server that answers each line with "echo:<line>". */
async function echoServer(): Promise<number> {
  const server = createTcpServer((socket) => {
    socket.on("data", (data) => socket.write(`echo:${data.toString()}`));
    socket.on("error", () => undefined);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  servers.push(server);
  return portOf(server);
}

/** An HTTP server that answers with the path it was asked for. */
async function httpServer(): Promise<number> {
  const server: Server = createHttpServer((req, res) => res.end(`path:${req.url}`));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  servers.push(server);
  return portOf(server);
}

async function proxy(allow: string[], upstream?: number): Promise<number> {
  const server = await startEgressProxy({
    host: "127.0.0.1",
    port: 0,
    allow,
    upstream: upstream ? new URL(`http://127.0.0.1:${upstream}`) : undefined,
  });
  servers.push({
    close: (cb) => {
      server.closeAllConnections();
      server.close(cb);
    },
  });
  return portOf(server);
}

/** Send a CONNECT, then "hi" through the tunnel when it opens; resolves with everything read. */
function tunnel(proxyPort: number, authority: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(proxyPort, "127.0.0.1", () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    let text = "";
    socket.on("data", (data) => {
      text += data.toString();
      if (text.startsWith("HTTP/1.1 200") && text.endsWith("\r\n\r\n")) socket.write("hi");
      if (text.includes("echo:hi")) socket.end();
    });
    socket.on("end", () => resolve(text));
    socket.on("close", () => resolve(text));
    socket.on("error", reject);
  });
}

/** A plain HTTP GET through the proxy, in absolute form. */
function proxiedGet(proxyPort: number, url: string): Promise<{ status: string; body: string }> {
  return new Promise((resolve, reject) => {
    const socket = connect(proxyPort, "127.0.0.1", () => {
      socket.write(
        `GET ${url} HTTP/1.1\r\nHost: ${new URL(url).host}\r\nConnection: close\r\n\r\n`,
      );
    });
    let text = "";
    socket.on("data", (data) => {
      text += data.toString();
    });
    socket.on("close", () => {
      const [head = "", body = ""] = text.split("\r\n\r\n");
      resolve({ status: head.split("\r\n")[0] ?? "", body });
    });
    socket.on("error", reject);
  });
}

describe("egress proxy", () => {
  it("tunnels CONNECT to an allowed host", async () => {
    const target = await echoServer();
    const port = await proxy(["localhost"]);
    const text = await tunnel(port, `localhost:${target}`);
    expect(text).toContain("HTTP/1.1 200 Connection Established");
    expect(text).toContain("echo:hi");
  });

  it("refuses CONNECT to a host that isn't allowed, naming it, and logs it", async () => {
    const lines: string[] = [];
    const server = await startEgressProxy({
      host: "127.0.0.1",
      port: 0,
      allow: ["registry.npmjs.org"],
      log: (line) => lines.push(line),
    });
    servers.push(server);
    const text = await tunnel(portOf(server), "example.com:443");
    expect(text).toMatch(/^HTTP\/1\.1 403 Forbidden/);
    expect(text).toContain("X-CodeFactory-Egress: denied");
    expect(text).toContain("blocked example.com");
    expect(lines).toEqual(["egress: denied CONNECT example.com:443"]);
  });

  it("never tunnels to an IP address, even one on the list", async () => {
    const target = await echoServer();
    const port = await proxy(["127.0.0.1", "localhost"]);
    expect(await tunnel(port, `127.0.0.1:${target}`)).toMatch(/^HTTP\/1\.1 403/);
  });

  it("forwards plain HTTP to an allowed host and refuses others", async () => {
    const target = await httpServer();
    const port = await proxy(["localhost"]);
    const ok = await proxiedGet(port, `http://localhost:${target}/pkg?x=1`);
    expect(ok.status).toBe("HTTP/1.1 200 OK");
    expect(ok.body).toBe("path:/pkg?x=1");
    const denied = await proxiedGet(port, "http://example.com/");
    expect(denied.status).toBe("HTTP/1.1 403 Forbidden");
  });

  it("goes through an upstream proxy, which still sees only allowed hosts", async () => {
    const target = await echoServer();
    const upstream = await proxy(["localhost"]);
    const port = await proxy(["localhost"], upstream);
    expect(await tunnel(port, `localhost:${target}`)).toContain("echo:hi");
    expect(await tunnel(port, "example.com:443")).toMatch(/^HTTP\/1\.1 403/);
  });

  it("answers 502 when an allowed host can't be reached", async () => {
    const free = await echoServer();
    await new Promise<void>((r) => servers.pop()?.close(() => r()));
    const port = await proxy(["localhost"]);
    expect(await tunnel(port, `localhost:${free}`)).toMatch(/^HTTP\/1\.1 502/);
  });
});

describe("egress proxy arguments", () => {
  it("reads targets with and without a port", () => {
    expect(parseTarget("example.com:8443", 443)).toEqual({ host: "example.com", port: 8443 });
    expect(parseTarget("Example.COM", 443)).toEqual({ host: "example.com", port: 443 });
    expect(parseTarget("example.com:99999", 443)).toBeNull();
    expect(parseTarget("", 443)).toBeNull();
  });

  it("parses the command line and refuses an upstream with credentials", () => {
    expect(
      parseEgressArgs([
        "--listen",
        "0.0.0.0:3128",
        "--allow",
        "github.com",
        "--allow",
        "*.example.com",
        "--upstream",
        "http://proxy.corp.example:8080",
      ]),
    ).toMatchObject({
      host: "0.0.0.0",
      port: 3128,
      allow: ["github.com", "*.example.com"],
    });
    expect(() => parseEgressArgs(["--allow", "github.com"])).toThrow(/Usage/);
    expect(() =>
      parseEgressArgs(["--listen", "0.0.0.0:3128", "--upstream", "http://u:p@proxy.example:8080"]),
    ).toThrow(/without a user name or password/);
  });
});
