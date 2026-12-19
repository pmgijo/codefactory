import { z } from "zod";
import { Timestamp } from "./common";

/**
 * Corporate certificates for Docker sandboxes (`docs/remote-runners.md` §5.2 "Corporate proxy").
 * On a network whose proxy inspects TLS, every HTTPS connection from a container sees
 * certificates signed by the company's own authority, which the container doesn't trust. A person
 * captures the chain the proxy presents for a known host, reads who issued it, and confirms once;
 * CodeFactory then mounts those certificates into every sandbox and points its tools at them.
 */

/** The host whose chain is captured: one every sandbox reaches anyway. */
export const SANDBOX_TRUST_HOST = "github.com";

/** Where a sandbox finds the trusted certificates (read-only). */
export const SANDBOX_TRUST_MOUNT = "/etc/codefactory/trust";
/** The captured authorities alone, for `NODE_EXTRA_CA_CERTS`. */
export const SANDBOX_TRUST_EXTRA = "corporate.pem";
/** The public roots plus the captured authorities, for tools that take one bundle. */
export const SANDBOX_TRUST_BUNDLE = "bundle.pem";

/**
 * The environment that points a sandbox's tools at the trusted certificates: Node (on top of its
 * own roots), OpenSSL-based tools, git, curl and Python's requests.
 */
export function sandboxTrustEnv(): string[] {
  const bundle = `${SANDBOX_TRUST_MOUNT}/${SANDBOX_TRUST_BUNDLE}`;
  return [
    `NODE_EXTRA_CA_CERTS=${SANDBOX_TRUST_MOUNT}/${SANDBOX_TRUST_EXTRA}`,
    `SSL_CERT_FILE=${bundle}`,
    `GIT_SSL_CAINFO=${bundle}`,
    `CURL_CA_BUNDLE=${bundle}`,
    `REQUESTS_CA_BUNDLE=${bundle}`,
  ];
}

/** One certificate of a captured chain, as a person reads it before trusting it. */
export const SandboxCertificate = z.object({
  subject: z.string(),
  issuer: z.string(),
  /** SHA-256 fingerprint, `AB:CD:…`: what a person confirms. */
  fingerprint256: z.string().min(1),
  validTo: z.string(),
  /** Its own issuer: the chain's root. */
  selfSigned: z.boolean(),
});
export type SandboxCertificate = z.infer<typeof SandboxCertificate>;

/**
 * `POST /api/execution/sandbox-trust/capture`: the authorities that signed the chain this machine
 * sees for `SANDBOX_TRUST_HOST` (the server's own certificate left out), through `proxy` when one
 * is in use. `inspected: false` when the chain is publicly trusted, so nothing needs trusting.
 */
export const SandboxTrustCapture = z.object({
  host: z.string(),
  proxy: z.string().nullable(),
  inspected: z.boolean(),
  certificates: z.array(SandboxCertificate),
  /** The chain ends at a self-signed root. False: a root couldn't be found, so it may not work. */
  complete: z.boolean(),
});
export type SandboxTrustCapture = z.infer<typeof SandboxTrustCapture>;

/** `PUT /api/execution/sandbox-trust`: trust the last capture; the fingerprints confirm what was shown. */
export const SandboxTrustRequest = z.object({
  fingerprints: z.array(z.string().min(1)).min(1).max(10),
});
export type SandboxTrustRequest = z.infer<typeof SandboxTrustRequest>;

/** The certificates sandboxes trust now, as kept beside them on this machine. */
export const SandboxTrust = z.object({
  host: z.string(),
  certificates: z.array(SandboxCertificate).min(1),
  trustedAt: Timestamp,
});
export type SandboxTrust = z.infer<typeof SandboxTrust>;

/** `GET`, `PUT` and `DELETE /api/execution/sandbox-trust`: the trust in force, or none. */
export const SandboxTrustResponse = z.object({ trust: SandboxTrust.nullable() });
export type SandboxTrustResponse = z.infer<typeof SandboxTrustResponse>;

/** One step of the sandbox network check, in order. */
export const SandboxCheckStep = z.object({
  name: z.string(),
  ok: z.boolean(),
  detail: z.string(),
  /** What to do when it failed. */
  fix: z.string().optional(),
});
export type SandboxCheckStep = z.infer<typeof SandboxCheckStep>;

/**
 * `POST /api/execution/sandbox-check`: can a sandbox reach `SANDBOX_TRUST_HOST` over HTTPS?
 * The proxy from this machine, then from a container, with the trusted certificates.
 */
export const SandboxCheckResponse = z.object({
  proxy: z.string().nullable(),
  ok: z.boolean(),
  steps: z.array(SandboxCheckStep),
});
export type SandboxCheckResponse = z.infer<typeof SandboxCheckResponse>;
