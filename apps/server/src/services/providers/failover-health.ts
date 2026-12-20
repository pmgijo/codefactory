import {
  FAILOVER_PROVIDERS,
  type ProviderDown,
  type ProviderDownReason,
  type ProviderFailoverStatus,
} from "@codefactory/contracts";
import { errorMessage } from "../errors";

/**
 * Which failover providers are down, and the checks that bring them back
 * (`provider-failover.ts` in contracts). In memory only: after a restart every provider is tried
 * again, and the next failure marks it down again.
 *
 * A check sends no prompt and spends no tokens (`ProviderCheck`). It runs only while a provider
 * is down and the switch is on: every minute for the first few, then every five minutes, never
 * before a limit's known reset. Two good checks in a row bring the provider back. A provider
 * that goes down again for the same reason soon after it came back waits longer before its
 * first check each time (up to an hour). A limit that gave no reset time (a gateway budget,
 * which no check can see) waits half an hour before its first check, and twice as long at each
 * strike, up to eight hours, so it is not tried on every new session.
 */

export const CHECK_FAST_MS = 60_000;
export const CHECK_SLOW_MS = 5 * 60_000;
/** Checks at the fast pace before the slow one. */
export const FAST_CHECKS = 5;
/** Good checks in a row that bring a provider back. */
export const GOOD_CHECKS = 2;
/** Back again and down for the same reason within this time: a strike. */
export const STRIKE_WINDOW_MS = 60 * 60_000;
export const MAX_FIRST_CHECK_MS = 60 * 60_000;
/**
 * A limit that gave no reset time (a model gateway's budget), which no check can see: the first
 * check waits this long, twice as long at each strike (a strike counts within twice the last
 * wait), up to `MAX_LIMIT_WAIT_MS`.
 */
export const LIMIT_FIRST_CHECK_MS = 30 * 60_000;
export const MAX_LIMIT_WAIT_MS = 8 * 60 * 60_000;

/** A zero-token check of a down provider: whether it works now. Throws count as "no". */
export type ProviderCheck = (down: ProviderDown) => Promise<boolean>;

export interface ProviderHealthDeps {
  /** The switch (`settings.providers.autoSwitchOnLimit`). */
  enabled: () => boolean;
  check: ProviderCheck;
  now?: () => number;
  log?: (message: string) => void;
}

interface Entry extends ProviderDown {
  checks: number;
}

export class ProviderHealth {
  private readonly down = new Map<string, Entry>();
  /** When each provider last came back, and how many strikes it has, for the first-check wait. */
  private readonly history = new Map<
    string,
    { upAt: number; reason: string; strikes: number; wait: number }
  >();
  /** Told when a provider works again (the factory lets new work use it at once). */
  private readonly upListeners = new Set<(provider: string) => void>();
  private timer: NodeJS.Timeout | undefined;
  private checking = false;
  private stopped = false;

  constructor(private readonly deps: ProviderHealthDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  enabled(): boolean {
    return this.deps.enabled();
  }

  /** Whether failover keeps new work away from this provider now. */
  isDown(provider: string): boolean {
    return this.enabled() && this.down.has(provider);
  }

  /**
   * The provider that stands in for `provider`: the other one of the pair, when this runner
   * loaded it and it isn't down. Undefined when there is none, or the switch is off.
   */
  fallbackFor(provider: string, loaded: readonly string[]): string | undefined {
    if (!this.enabled() || !(FAILOVER_PROVIDERS as readonly string[]).includes(provider)) {
      return undefined;
    }
    return FAILOVER_PROVIDERS.find((p) => p !== provider && loaded.includes(p) && !this.isDown(p));
  }

  /** The provider a new agent session starts on: `provider`, or its stand-in while it is down. */
  substitute(provider: string, loaded: readonly string[]): string {
    if (!this.isDown(provider)) return provider;
    return this.fallbackFor(provider, loaded) ?? provider;
  }

  /** Keep new work away from `provider` until its checks bring it back. */
  markDown(
    provider: string,
    reason: ProviderDownReason,
    message: string,
    retryAt: string | null = null,
  ): void {
    if (this.stopped) return;
    const now = this.now();
    const existing = this.down.get(provider);
    // Already down for this reason (more sessions failing on it): no new strike, same schedule.
    if (existing && existing.reason === reason && existing.retryAt === retryAt) {
      existing.message = message;
      return;
    }
    const past = this.history.get(provider);
    // A limit with no reset time: no check sees it lift, so only waiting longer each time helps.
    const blind = reason === "limit" && !retryAt;
    const window = blind ? Math.max(STRIKE_WINDOW_MS, 2 * (past?.wait ?? 0)) : STRIKE_WINDOW_MS;
    const strikes =
      past && past.reason === reason && now - past.upAt < window ? past.strikes + 1 : 0;
    const wait = blind
      ? Math.min(LIMIT_FIRST_CHECK_MS * 2 ** strikes, MAX_LIMIT_WAIT_MS)
      : Math.min(CHECK_FAST_MS * 2 ** strikes, MAX_FIRST_CHECK_MS);
    this.history.set(provider, { upAt: past?.upAt ?? 0, reason, strikes, wait });
    const reset = retryAt ? Date.parse(retryAt) : Number.NaN;
    const first = Number.isFinite(reset) ? Math.max(now + wait, reset) : now + wait;
    this.down.set(provider, {
      provider,
      reason,
      message,
      since: existing?.since ?? new Date(now).toISOString(),
      retryAt,
      nextCheckAt: new Date(first).toISOString(),
      goodChecks: 0,
      checks: 0,
    });
    this.deps.log?.(`failover: ${provider} is down (${reason}): ${message}`);
    this.schedule();
  }

  /** `provider` works again (two good checks, or a session on it just worked). */
  markUp(provider: string, why: string): void {
    const entry = this.down.get(provider);
    if (!entry) return;
    this.down.delete(provider);
    const past = this.history.get(provider);
    this.history.set(provider, {
      upAt: this.now(),
      reason: entry.reason,
      strikes: past?.strikes ?? 0,
      wait: past?.wait ?? 0,
    });
    this.deps.log?.(`failover: ${provider} works again (${why})`);
    this.schedule();
    for (const listener of this.upListeners) listener(provider);
  }

  /** Call `listener` each time a provider down works again. Returns the unsubscribe. */
  onUp(listener: (provider: string) => void): () => void {
    this.upListeners.add(listener);
    return () => this.upListeners.delete(listener);
  }

  status(): ProviderFailoverStatus {
    return {
      enabled: this.enabled(),
      down: this.enabled() ? [...this.down.values()].map(({ checks: _c, ...d }) => d) : [],
    };
  }

  /** Run the checks that are due (also called by the timer). */
  async runChecks(): Promise<void> {
    if (this.checking || this.stopped || !this.enabled()) return;
    this.checking = true;
    try {
      const now = this.now();
      for (const entry of [...this.down.values()]) {
        if (Date.parse(entry.nextCheckAt) > now) continue;
        const ok = await this.deps.check(entry).catch((error: unknown) => {
          this.deps.log?.(`failover: checking ${entry.provider}: ${errorMessage(error)}`);
          return false;
        });
        const current = this.down.get(entry.provider);
        if (current !== entry) continue; // marked again meanwhile
        entry.checks += 1;
        entry.goodChecks = ok ? entry.goodChecks + 1 : 0;
        if (entry.goodChecks >= GOOD_CHECKS) {
          this.markUp(entry.provider, "checks passed");
          continue;
        }
        const pace = entry.checks < FAST_CHECKS ? CHECK_FAST_MS : CHECK_SLOW_MS;
        entry.nextCheckAt = new Date(this.now() + (ok ? CHECK_FAST_MS : pace)).toISOString();
      }
    } finally {
      this.checking = false;
      this.schedule();
    }
  }

  /** A timer for the next due check, only while something is down and the switch is on. */
  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.stopped || this.down.size === 0 || !this.enabled()) return;
    const next = Math.min(...[...this.down.values()].map((d) => Date.parse(d.nextCheckAt)));
    const wait = Math.max(1_000, next - this.now());
    this.timer = setTimeout(() => void this.runChecks(), Math.min(wait, 2 ** 31 - 1));
    this.timer.unref?.();
  }

  /** The switch changed: start or stop the timer. */
  settingsChanged(): void {
    this.schedule();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
