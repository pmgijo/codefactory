import { X509Certificate } from "node:crypto";
import { request as httpRequest } from "node:http";
import { connect as netConnect, type Socket } from "node:net";
import * as tls from "node:tls";
import type { SandboxCertificate, SandboxTrustCapture } from "@codefactory/contracts";

/**
 * Capture the chain a TLS-inspecting proxy presents (`docs/remote-runners.md` §5.2 "Corporate
 * proxy"). Such a proxy often sends only the certificate it made for the host, without the
 * intermediate that signed it, so the chain is completed the way a browser does: from this
 * machine's trust store (on Windows, the Windows store, read without admin rights) and from each
 * certificate's "CA Issuers" address. Nothing here trusts anything: a person confirms first.
 */

/** Longest chain followed, and the most bytes read for one issuer certificate. */
const MAX_DEPTH = 6;
const MAX_ISSUER_BYTES = 64 * 1024;
const TIMEOUT_MS = 10_000;

/** A proxy as this machine reaches it. */
export interface ProxyAddress {
  hostname: string;
  port: number;
}

/** `http://host:port` as a `ProxyAddress`. */
export function proxyAddress(url: string): ProxyAddress {
  const u = new URL(url);
  return { hostname: u.hostname.replace(/^\[|\]$/g, ""), port: Number(u.port || 80) };
}

/** A distinguished name on one line: `CN=Example Root, O=Example`. */
function oneLine(name: string): string {
  return name
    .split("\n")
    .map((part) => part.trim())
    .filter(Boolean)
    .join(", ");
}

export function isSelfSigned(cert: X509Certificate): boolean {
  return cert.checkIssued(cert) && cert.verify(cert.publicKey);
}

/** Whether `issuer` signed `cert`. */
function issued(issuer: X509Certificate, cert: X509Certificate): boolean {
  return cert.checkIssued(issuer) && cert.verify(issuer.publicKey);
}

export function describeCertificate(cert: X509Certificate): SandboxCertificate {
  return {
    subject: oneLine(cert.subject),
    issuer: oneLine(cert.issuer),
    fingerprint256: cert.fingerprint256,
    validTo: cert.validTo,
    selfSigned: isSelfSigned(cert),
  };
}

/** The certificate's "CA Issuers" addresses (plain http only, as the standard has them). */
export function caIssuerUrls(cert: X509Certificate): string[] {
  return (cert.infoAccess ?? "")
    .split("\n")
    .map((line) => /^CA Issuers - URI:(http:\/\/\S+)$/.exec(line.trim())?.[1])
    .filter((url): url is string => url !== undefined);
}

/** Where a chain's missing issuers are looked for. */
export interface IssuerSources {
  /** Certificates this machine trusts (its own store and the public roots). */
  roots: readonly X509Certificate[];
  /** Fetch a "CA Issuers" address; null when it can't be read. */
  fetchIssuer?: (url: string) => Promise<Buffer | null>;
}

/**
 * The chain from `presented[0]` (the host's certificate) up to a self-signed root: issuers come
 * from the presented certificates first, then `roots`, then "CA Issuers" addresses.
 */
export async function completeChain(
  presented: readonly X509Certificate[],
  sources: IssuerSources,
): Promise<{ chain: X509Certificate[]; complete: boolean }> {
  const first = presented[0];
  if (!first) return { chain: [], complete: false };
  const chain = [first];
  while (chain.length < MAX_DEPTH) {
    const top = chain[chain.length - 1] as X509Certificate;
    if (isSelfSigned(top)) return { chain, complete: true };
    const found =
      presented.find((c) => c !== top && issued(c, top)) ??
      sources.roots.find((c) => issued(c, top)) ??
      (await fromIssuerUrls(top, sources));
    if (!found || chain.some((c) => c.fingerprint256 === found.fingerprint256)) break;
    chain.push(found);
  }
  return { chain, complete: false };
}

async function fromIssuerUrls(
  cert: X509Certificate,
  sources: IssuerSources,
): Promise<X509Certificate | undefined> {
  if (!sources.fetchIssuer) return undefined;
  for (const url of caIssuerUrls(cert)) {
    const body = await sources.fetchIssuer(url).catch(() => null);
    if (!body) continue;
    try {
      const candidate = new X509Certificate(body);
      if (issued(candidate, cert)) return candidate;
    } catch {
      // Not a certificate: try the next address.
    }
  }
  return undefined;
}

/** Whether a completed chain ends at one of the public roots CodeFactory's Node ships with. */
export function publiclyTrusted(
  chain: readonly X509Certificate[],
  publicRoots: readonly X509Certificate[],
): boolean {
  const top = chain[chain.length - 1];
  if (!top) return false;
  return publicRoots.some((r) => r.fingerprint256 === top.fingerprint256 || issued(r, top));
}

/** Node's bundled public roots. */
export function publicRoots(): X509Certificate[] {
  return tls.rootCertificates.map((pem) => new X509Certificate(pem));
}

/** This machine's own trusted roots (Windows store, macOS keychain, system bundle), when Node can read them. */
export function systemRoots(): X509Certificate[] {
  const read = (tls as { getCACertificates?: (kind: string) => string[] }).getCACertificates;
  try {
    return (read?.("system") ?? []).map((pem) => new X509Certificate(pem));
  } catch {
    return [];
  }
}

/** Open a tunnel to `host:port` through an HTTP proxy (`CONNECT`). */
function tunnel(proxy: ProxyAddress, host: string, port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = netConnect({ host: proxy.hostname, port: proxy.port });
    let head = "";
    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    socket.setTimeout(TIMEOUT_MS, () => fail(new Error("The proxy didn't answer in time")));
    socket.once("error", fail);
    socket.once("connect", () =>
      socket.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n\r\n`),
    );
    const onData = (chunk: Buffer) => {
      head += chunk.toString("latin1");
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) {
        if (head.length > 16_384) fail(new Error("The proxy's answer was too long"));
        return;
      }
      socket.off("data", onData);
      const status = head.slice(0, head.indexOf("\r\n"));
      if (!/^HTTP\/1\.[01] 200\b/.test(status)) {
        fail(new Error(`The proxy refused the tunnel: ${status}`));
        return;
      }
      socket.setTimeout(0);
      socket.off("error", fail);
      resolve(socket);
    };
    socket.on("data", onData);
  });
}

/** The certificates `host` presents (the host's own first), through `proxy` when given. */
export async function presentedChain(
  host: string,
  proxy: ProxyAddress | undefined,
  port = 443,
): Promise<X509Certificate[]> {
  const socket = proxy ? await tunnel(proxy, host, port) : undefined;
  return new Promise((resolve, reject) => {
    const conn = tls.connect({
      ...(socket ? { socket } : { host, port }),
      servername: host,
      // Read, not trusted: the chain is shown to a person, who decides.
      rejectUnauthorized: false,
    });
    conn.setTimeout(TIMEOUT_MS, () => {
      conn.destroy();
      reject(new Error(`${host} didn't complete the TLS handshake in time`));
    });
    conn.once("error", reject);
    conn.once("secureConnect", () => {
      const certs: X509Certificate[] = [];
      let peer: tls.DetailedPeerCertificate | undefined = conn.getPeerCertificate(true);
      while (peer?.raw && certs.length < MAX_DEPTH) {
        const cert = new X509Certificate(peer.raw);
        if (certs.some((c) => c.fingerprint256 === cert.fingerprint256)) break;
        certs.push(cert);
        peer = peer.issuerCertificate;
      }
      conn.end();
      resolve(certs);
    });
  });
}

/** Fetch a "CA Issuers" address, through `proxy` when given. */
export function fetchIssuer(url: string, proxy: ProxyAddress | undefined): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const target = new URL(url);
    const req = httpRequest(
      proxy
        ? {
            host: proxy.hostname,
            port: proxy.port,
            path: url,
            headers: { Host: target.host },
          }
        : url,
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(null);
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_ISSUER_BYTES) req.destroy();
          else chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks)));
        res.on("error", () => resolve(null));
      },
    );
    req.setTimeout(TIMEOUT_MS / 2, () => req.destroy());
    req.on("error", () => resolve(null));
    req.end();
  });
}

/** A capture with the certificates themselves, which a person may then trust. */
export interface CapturedTrust {
  capture: SandboxTrustCapture;
  /** PEM of each authority in `capture.certificates`, in the same order. */
  pems: string[];
}

/**
 * Capture `host`'s chain through `proxy` and keep its authorities (not the host's own
 * certificate). When the chain ends at a public root, nothing needs trusting.
 */
export async function captureTrust(
  host: string,
  proxy: { host: string } | undefined,
): Promise<CapturedTrust> {
  const address = proxy ? proxyAddress(proxy.host) : undefined;
  const presented = await presentedChain(host, address);
  const publics = publicRoots();
  const { chain, complete } = await completeChain(presented, {
    roots: [...systemRoots(), ...publics],
    fetchIssuer: (url) => fetchIssuer(url, address),
  });
  const inspected = !publiclyTrusted(chain, publics);
  const authorities = inspected ? chain.slice(1) : [];
  return {
    capture: {
      host,
      proxy: proxy?.host ?? null,
      inspected,
      certificates: authorities.map(describeCertificate),
      complete,
    },
    pems: authorities.map((c) => c.toString()),
  };
}
