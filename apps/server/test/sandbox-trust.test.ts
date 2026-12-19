import { X509Certificate } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SANDBOX_TRUST_MOUNT, sandboxTrustEnv } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { hostGatewayArgs, httpsCheckArgs, trustArgs } from "../src/execution/docker/trust-args";
import { parseProxy, resolveSandboxProxy } from "../src/execution/egress";
import {
  type CapturedTrust,
  caIssuerUrls,
  completeChain,
  describeCertificate,
  publiclyTrusted,
} from "../src/execution/trust/capture";
import { explain } from "../src/execution/trust/check";
import { SandboxTrustService } from "../src/execution/trust/service";

/** Corporate proxy and certificates for Docker sandboxes (`docs/remote-runners.md` §5.2). */

const fixture = (name: string) =>
  new X509Certificate(readFileSync(join(__dirname, "fixtures", "sandbox-trust", name)));
const root = fixture("root.pem");
const issuing = fixture("int.pem");
const leaf = fixture("leaf.pem");

describe("completing an inspected chain", () => {
  it("finds the intermediate the proxy left out from its CA Issuers address, and the root in the store", async () => {
    expect(caIssuerUrls(leaf)).toEqual(["http://pki.example.test/issuing.crt"]);
    const fetched: string[] = [];
    const { chain, complete } = await completeChain([leaf], {
      roots: [root],
      fetchIssuer: async (url) => {
        fetched.push(url);
        return issuing.raw;
      },
    });
    expect(fetched).toEqual(["http://pki.example.test/issuing.crt"]);
    expect(chain.map((c) => c.subject)).toEqual([leaf.subject, issuing.subject, root.subject]);
    expect(complete).toBe(true);
    expect(publiclyTrusted(chain, [])).toBe(false);
    expect(publiclyTrusted(chain, [root])).toBe(true);
    expect(describeCertificate(root)).toMatchObject({
      subject: "CN=Example Inspection Root, O=Example",
      selfSigned: true,
    });
  });

  it("says when no root can be found", async () => {
    const { chain, complete } = await completeChain([leaf, issuing], { roots: [] });
    expect(chain).toHaveLength(2);
    expect(complete).toBe(false);
  });
});

describe("the sandbox proxy", () => {
  const listening = async () => true;
  it("takes the setting first, then HTTPS_PROXY, then a local proxy on Windows", async () => {
    const env = { HTTPS_PROXY: "http://proxy.example:8080" };
    expect(
      await resolveSandboxProxy({ setting: "127.0.0.1:3128", env, platform: "linux" }),
    ).toEqual({
      host: "http://127.0.0.1:3128",
      container: "http://host.docker.internal:3128",
      source: "setting",
    });
    expect(await resolveSandboxProxy({ setting: null, env, platform: "win32" })).toMatchObject({
      container: "http://proxy.example:8080",
      source: "environment",
    });
    expect(
      await resolveSandboxProxy({ setting: null, env: {}, platform: "win32", listening }),
    ).toMatchObject({ container: "http://host.docker.internal:3128", source: "default" });
    expect(
      await resolveSandboxProxy({
        setting: null,
        env: {},
        platform: "win32",
        listening: async () => false,
      }),
    ).toBeUndefined();
    expect(
      await resolveSandboxProxy({ setting: null, env: {}, platform: "linux", listening }),
    ).toBeUndefined();
    expect(() => parseProxy("http://me:pw@proxy:1", "setting")).toThrow(/user name or password/);
  });
});

describe("trust in containers", () => {
  it("mounts the certificates read-only and points every tool at them", () => {
    expect(trustArgs(undefined)).toEqual([]);
    const args = trustArgs("/home/me/.codefactory/sandbox-trust");
    expect(args.slice(0, 2)).toEqual([
      "--mount",
      `type=bind,source=/home/me/.codefactory/sandbox-trust,target=${SANDBOX_TRUST_MOUNT},readonly`,
    ]);
    for (const pair of sandboxTrustEnv()) expect(args).toContain(pair);
    expect(sandboxTrustEnv().map((p) => p.split("=")[0])).toEqual([
      "NODE_EXTRA_CA_CERTS",
      "SSL_CERT_FILE",
      "GIT_SSL_CAINFO",
      "CURL_CA_BUNDLE",
      "REQUESTS_CA_BUNDLE",
    ]);
  });

  it("adds host.docker.internal only on Linux, and runs the check through the proxy", () => {
    expect(hostGatewayArgs("http://host.docker.internal:3128", "win32")).toEqual([]);
    expect(hostGatewayArgs("http://host.docker.internal:3128", "linux")).toEqual([
      "--add-host",
      "host.docker.internal:host-gateway",
    ]);
    const args = httpsCheckArgs("img", {
      url: "https://github.com",
      proxy: "http://host.docker.internal:3128",
      platform: "win32",
    });
    expect(args).toContain("HTTPS_PROXY=http://host.docker.internal:3128");
    expect(args.slice(-1)).toEqual(["https://github.com"]);
  });

  it("explains the usual failures", () => {
    const proxy = parseProxy("http://127.0.0.1:3128", "default");
    expect(
      explain("ERROR SELF_SIGNED_CERT_IN_CHAIN self-signed certificate in certificate chain", {
        proxy,
        trustDir: undefined,
      }).fix,
    ).toMatch(/Capture/);
    expect(
      explain("ERROR ECONNREFUSED connect ECONNREFUSED", { proxy, trustDir: undefined }).fix,
    ).toMatch(/127\.0\.0\.1/);
  });
});

describe("trusting certificates", () => {
  let home: string;
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const captured: CapturedTrust = {
    capture: {
      host: "github.com",
      proxy: "http://127.0.0.1:3128",
      inspected: true,
      complete: true,
      certificates: [describeCertificate(issuing), describeCertificate(root)],
    },
    pems: [issuing.toString(), root.toString()],
  };

  function service(enabled = true) {
    home = mkdtempSync(join(tmpdir(), "codefactory-trust-"));
    return new SandboxTrustService({
      home,
      settings: () => ({ enabled, proxy: "http://127.0.0.1:3128" }),
      env: {},
      platform: "linux",
      capture: async () => captured,
      listening: async () => true,
      now: () => new Date("2026-12-19T00:00:00.000Z"),
    });
  }

  it("trusts only what a person confirmed, and can be removed", async () => {
    const s = service();
    expect(() => s.trust(["x"])).toThrow(
      expect.objectContaining({ code: "sandbox_trust_no_capture" }),
    );
    const capture = await s.capture();
    expect(capture.certificates.map((c) => c.subject)).toEqual([
      "CN=Example Issuing CA, O=Example",
      "CN=Example Inspection Root, O=Example",
    ]);
    expect(() => s.trust([issuing.fingerprint256])).toThrow(
      expect.objectContaining({ code: "sandbox_trust_mismatch" }),
    );
    s.trust([root.fingerprint256, issuing.fingerprint256]);
    expect(s.current()?.certificates).toHaveLength(2);
    const dir = s.mountDir() ?? "";
    expect(readFileSync(join(dir, "corporate.pem"), "utf8")).toContain(root.toString().trim());
    const bundle = readFileSync(join(dir, "bundle.pem"), "utf8");
    expect(bundle).toContain(issuing.toString().trim());
    expect(bundle.split("BEGIN CERTIFICATE").length).toBeGreaterThan(100);
    s.untrust();
    expect(s.current()).toBeNull();
    expect(existsSync(dir)).toBe(false);
  });

  it("does nothing while sandboxes are switched off", async () => {
    const s = service(false);
    await expect(s.capture()).rejects.toMatchObject({ code: "sandboxes_disabled" });
    expect(s.mountDir()).toBeUndefined();
  });

  it("checks the proxy, the certificates and a container", async () => {
    const s = service();
    const before = await s.check();
    // No Docker in this service: the container step says so.
    expect(before.steps.map((step) => [step.name, step.ok])).toEqual([
      ["Proxy", true],
      ["Certificates", false],
      ["From a container", false],
    ]);
    await s.capture();
    s.trust(captured.capture.certificates.map((c) => c.fingerprint256));
    const after = await s.check();
    expect(after.steps[1]).toMatchObject({ name: "Certificates", ok: true });
  });
});
