import { z } from "zod";
import { Id, ProviderId, Timestamp } from "./common";

/**
 * Provider failover for agent sessions, under the existing switch "Switch provider automatically
 * when a limit is hit" (`settings.providers.autoSwitchOnLimit`, §8.1). It adds no setting of its
 * own. When an agent session's turn fails because of its provider:
 * - a key the gateway rejected is read again from the keychain, and the session reopens with it
 *   and continues, once, with no runner restart;
 * - a usage limit or gateway budget, a sign-in that keeps failing, or a gateway that stays down
 *   marks the provider down, and the session is handed off (§9) to the other provider of the
 *   pair, on the same branch with a brief of its work, without the user;
 * - new agent sessions whose provider is down start on the other one; the saved choice in
 *   Settings never changes;
 * - while a provider is down, a check that sends no prompt looks every minute (every five after
 *   a few failures) whether it works again, and after two good checks in a row it is used again.
 */

/** The providers that stand in for each other, in order of preference. */
export const FAILOVER_PROVIDERS = ["claude", "copilot"] as const;

/** Why a provider is down. */
export const ProviderDownReason = z.enum(["key", "signin", "limit", "unreachable"]);
export type ProviderDownReason = z.infer<typeof ProviderDownReason>;

/** A provider that failover is keeping new work away from, and when it is checked next. */
export const ProviderDown = z.object({
  provider: ProviderId,
  reason: ProviderDownReason,
  /** What failed, safe to show (never a key). */
  message: z.string(),
  since: Timestamp,
  /** When the provider said its limit resets, if it did: no check counts before then. */
  retryAt: Timestamp.nullable(),
  nextCheckAt: Timestamp,
  /** Good checks in a row so far (two bring it back). */
  goodChecks: z.int().min(0),
});
export type ProviderDown = z.infer<typeof ProviderDown>;

/** `GET /api/providers/failover`: whether failover is on and which providers are down. */
export const ProviderFailoverStatus = z.object({
  enabled: z.boolean(),
  down: z.array(ProviderDown),
});
export type ProviderFailoverStatus = z.infer<typeof ProviderFailoverStatus>;

/** The `code` of a `notice` item about an agent session's provider failover. */
export const PROVIDER_FAILOVER_CODE = "provider_failover";

/** `data` of a `notice` item with `code: "provider_failover"`. Provider ids, never names. */
export const ProviderFailoverData = z.object({
  /**
   * - `key_reloaded`: the gateway rejected the key; it was read again and the session continues.
   * - `handed_off`: the session continues on `to`, in session `sessionId`.
   * - `no_fallback`: `from` failed and the other provider can't take over now.
   */
  action: z.enum(["key_reloaded", "handed_off", "no_fallback"]),
  from: ProviderId,
  to: ProviderId.nullable(),
  reason: ProviderDownReason,
  /** The new session that continues the work, for `handed_off`. */
  sessionId: Id.nullable(),
});
export type ProviderFailoverData = z.infer<typeof ProviderFailoverData>;
