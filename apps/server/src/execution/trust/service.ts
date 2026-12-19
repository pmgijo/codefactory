import {
  SANDBOX_TRUST_HOST,
  type SandboxCheckResponse,
  type SandboxTrust,
  type SandboxTrustCapture,
} from "@codefactory/contracts";
import { badRequest, conflict } from "../../services/errors";
import type { ExecResult } from "../../services/exec";
import { resolveSandboxProxy, type SandboxProxy } from "../egress";
import { type CapturedTrust, captureTrust } from "./capture";
import { checkSteps } from "./check";
import { readTrust, removeTrust, trustDir, writeTrust } from "./store";

/**
 * Corporate certificates for sandboxes (`docs/remote-runners.md` §5.2 "Corporate proxy"). Capture
 * reads the chain the proxy presents and keeps it in memory; only a person's confirmation, naming
 * the fingerprints they were shown, writes it to disk for sandboxes to trust. Removing it stops
 * new sandboxes trusting it. All of it does nothing while sandboxes are switched off.
 */

export interface SandboxTrustDeps {
  home: string;
  /** `Settings.sandboxes`: the kill switch and the proxy setting. */
  settings: () => { enabled: boolean; proxy: string | null };
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** The Docker backend's HTTPS check; absent: the container step is skipped. */
  checkHttps?: (opts: { url: string; proxy?: string; trustDir?: string }) => Promise<ExecResult>;
  /** Capture a host's chain (tests script it). */
  capture?: (host: string, proxy: SandboxProxy | undefined) => Promise<CapturedTrust>;
  listening?: (host: string, port: number) => Promise<boolean>;
  now?: () => Date;
}

export class SandboxTrustService {
  private pending: CapturedTrust | undefined;

  constructor(private readonly deps: SandboxTrustDeps) {}

  /** The upstream proxy sandboxes use now. */
  proxy(): Promise<SandboxProxy | undefined> {
    return resolveSandboxProxy({
      setting: this.deps.settings().proxy,
      env: this.deps.env ?? process.env,
      platform: this.deps.platform ?? process.platform,
      ...(this.deps.listening ? { listening: this.deps.listening } : {}),
    });
  }

  current(): SandboxTrust | null {
    return readTrust(this.deps.home);
  }

  /** The folder new sandboxes mount, when sandboxes are on and certificates are trusted. */
  mountDir(): string | undefined {
    return this.deps.settings().enabled && this.current() ? trustDir(this.deps.home) : undefined;
  }

  private assertEnabled(): void {
    if (!this.deps.settings().enabled) {
      throw conflict("Docker sandboxes are switched off", "sandboxes_disabled");
    }
  }

  /** Capture the chain for `SANDBOX_TRUST_HOST`, for a person to read before trusting it. */
  async capture(): Promise<SandboxTrustCapture> {
    this.assertEnabled();
    const proxy = await this.proxy();
    try {
      this.pending = await (this.deps.capture ?? captureTrust)(SANDBOX_TRUST_HOST, proxy);
    } catch (error) {
      this.pending = undefined;
      throw badRequest(
        `Couldn't read ${SANDBOX_TRUST_HOST}'s certificates${proxy ? ` through ${proxy.host}` : ""}: ${error instanceof Error ? error.message : String(error)}`,
        "sandbox_trust_capture_failed",
      );
    }
    return this.pending.capture;
  }

  /** Trust the last capture; `fingerprints` must be exactly the ones it showed. */
  trust(fingerprints: readonly string[]): SandboxTrust {
    this.assertEnabled();
    const pending = this.pending;
    if (!pending) {
      throw conflict("Capture the certificates first", "sandbox_trust_no_capture");
    }
    const shown = pending.capture.certificates.map((c) => c.fingerprint256);
    if (shown.length === 0) {
      throw badRequest(
        "The capture found no certificate to trust: the connection isn't inspected, or its authority couldn't be found",
        "sandbox_trust_nothing",
      );
    }
    const asked = new Set(fingerprints);
    if (asked.size !== shown.length || shown.some((f) => !asked.has(f))) {
      throw conflict(
        "These aren't the certificates of the last capture: capture again and confirm what it shows",
        "sandbox_trust_mismatch",
      );
    }
    const trust: SandboxTrust = {
      host: pending.capture.host,
      certificates: pending.capture.certificates,
      trustedAt: (this.deps.now?.() ?? new Date()).toISOString(),
    };
    writeTrust(this.deps.home, trust, pending.pems);
    this.pending = undefined;
    return trust;
  }

  /** Stop trusting the certificates: new sandboxes get none. */
  untrust(): void {
    removeTrust(this.deps.home);
    this.pending = undefined;
  }

  /** Can a sandbox reach `SANDBOX_TRUST_HOST`? Each step with what to do when it fails. */
  async check(): Promise<SandboxCheckResponse> {
    this.assertEnabled();
    const proxy = await this.proxy();
    const steps = await checkSteps({
      host: SANDBOX_TRUST_HOST,
      proxy,
      trusted: this.current(),
      trustDir: this.current() ? trustDir(this.deps.home) : undefined,
      capture: this.deps.capture ?? captureTrust,
      listening: this.deps.listening,
      checkHttps: this.deps.checkHttps,
    });
    return { proxy: proxy?.host ?? null, ok: steps.every((s) => s.ok), steps };
  }
}
