import { createHash } from "node:crypto";
import type { GatewayConfig, ProviderDown } from "@codefactory/contracts";
import type { RunnerPort } from "../runner-port";
import type { ProviderCheck } from "./failover-health";

/**
 * The zero-token checks failover runs on a down provider (`failover-health.ts`). None sends a
 * prompt:
 * - through CodeFactory's gateway: `GET <gateway>/v1/models` with the key from the keychain,
 *   which lists models and spends nothing. 2xx is good, 401/403 or 5xx is not. When the gateway
 *   can't be reached from the server (a corporate proxy), a rejected key counts as fixed once
 *   the keychain holds a different one;
 * - otherwise: the runner's provider detection without model lists (`provider.detect`,
 *   `refreshModels: false`), which asks the CLI whether it is installed and signed in.
 * Neither can see a gateway's budget: a provider down for a limit with no reset time comes back
 * on a good check, and if it is still limited the next session marks it down again for longer.
 */

/** A key's fingerprint, so a rejected key is recognised without keeping it. */
export function keyFingerprint(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}

/** The gateway's root, without a trailing `/v1` or slash. */
function gatewayRoot(url: string): string {
  return url.replace(/\/+$/, "").replace(/\/v1$/i, "");
}

/** `GET /v1/models` on the gateway: true or false, or null when that says nothing (unreachable). */
export async function probeGateway(
  gateway: GatewayConfig,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<boolean | null> {
  const headers: Record<string, string> = { "x-portkey-api-key": gateway.apiKey };
  if (gateway.providerSlug) headers["x-portkey-provider"] = gateway.providerSlug;
  try {
    const res = await fetchImpl(`${gatewayRoot(gateway.url)}/v1/models`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.body?.cancel().catch(() => undefined);
    if (res.ok) return true;
    if (res.status === 401 || res.status === 403 || res.status >= 500) return false;
    return null;
  } catch {
    return null;
  }
}

export interface FailoverCheckDeps {
  /** CodeFactory's gateway for a provider, with the key as the keychain holds it now. */
  gateway: (provider: string) => Promise<GatewayConfig | undefined>;
  /** The fingerprint of the key the gateway last rejected for a provider. */
  rejectedKey: (provider: string) => string | undefined;
  runner: Pick<RunnerPort, "request">;
  fetch?: typeof fetch;
  now?: () => number;
}

export function failoverCheck(deps: FailoverCheckDeps): ProviderCheck {
  return async (down: ProviderDown) => {
    const now = deps.now?.() ?? Date.now();
    if (down.retryAt && Date.parse(down.retryAt) > now) return false;
    const gateway = await deps.gateway(down.provider);
    if (gateway) {
      const probe = await probeGateway(gateway, deps.fetch);
      if (probe !== null) return probe;
      if (down.reason !== "key") return false;
      const rejected = deps.rejectedKey(down.provider);
      return rejected !== undefined && keyFingerprint(gateway.apiKey) !== rejected;
    }
    const { statuses } = await deps.runner.request(
      { name: "provider.detect", providerId: down.provider, refreshModels: false },
      30_000,
    );
    const status = statuses.find((s) => s.providerId === down.provider);
    if (!status?.installed || status.loggedIn === false) return false;
    const expires = status.loginExpiresAt ? Date.parse(status.loginExpiresAt) : Number.NaN;
    return !(Number.isFinite(expires) && expires <= now);
  };
}

/** The fingerprints of keys a gateway rejected, by provider (never the keys). */
export class RejectedKeys {
  private readonly keys = new Map<string, string>();

  constructor(private readonly gateway: (provider: string) => Promise<GatewayConfig | undefined>) {}

  /** Remember the key the keychain holds now for `provider` as rejected. */
  async remember(provider: string): Promise<void> {
    const gateway = await this.gateway(provider);
    if (gateway) this.keys.set(provider, keyFingerprint(gateway.apiKey));
  }

  get(provider: string): string | undefined {
    return this.keys.get(provider);
  }
}
