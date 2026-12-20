import {
  FAILOVER_PROVIDERS,
  type ProviderDown,
  type ProviderDownReason,
  type ProviderFailoverStatus,
} from "@codefactory/contracts";
import { readJsonFile, writeJsonFile } from "../../json-file";
import { errorMessage } from "../errors";

/**
 * Which providers are down, and when they are tried again (`provider-failover.ts` in contracts),
 * for agent sessions, the Assistant and the factory alike, saved so a restart keeps it.
 *
 * A usage limit or budget lasts until its reset, else three hours; then one tiny real call
 * (`probe`: no zero-token check sees a budget) says whether it is over. Still limited waits three
 * hours more; a call that can't tell (no gateway, network) ends it. Anything else is checked
 * without a prompt while the switch is on: every minute for the first few, then every five; two
 * good checks in a row bring it back, and a strike waits longer for the first check (up to an
 * hour). A turn that works on a provider brings it back at once.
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
/** How long a limit with no reset time (a gateway's budget) waits between probes. */
export const LIMIT_WAIT_MS = 3 * 60 * 60_000;

/** A zero-token check of a down provider: whether it works now. Throws count as "no". */
export type ProviderCheck = (down: ProviderDown) => Promise<boolean>;
/** One tiny real call to a provider at a limit: still `limited`, `ok`, or `unknown`. */
export type LimitProbe = (down: ProviderDown) => Promise<"ok" | "limited" | "unknown">;

export interface ProviderHealthDeps {
  /** The switch (`settings.providers.autoSwitchOnLimit`). */
  enabled: () => boolean;
  check: ProviderCheck;
  probe?: LimitProbe;
  /** Where the state is saved (none: in memory only). */
  file?: string;
  now?: () => number;
  log?: (message: string) => void;
}

interface Entry extends ProviderDown {
  checks: number;
}

/** When a provider last came back, and its strikes, for the first-check wait. */
type Past = { upAt: number; reason: string; strikes: number };

export class ProviderHealth {
  private readonly down = new Map<string, Entry>();
  private readonly history = new Map<string, Past>();
  /** Told when a provider works again (the factory lets new work use it at once). */
  private readonly upListeners = new Set<(provider: string) => void>();
  private timer: NodeJS.Timeout | undefined;
  private checking = false;
  private stopped = false;

  constructor(private readonly deps: ProviderHealthDeps) {
    const saved = deps.file ? readJsonFile(deps.file) : undefined;
    const { down, history } = (saved ?? {}) as { down?: Entry[]; history?: [string, Past][] };
    for (const entry of down ?? []) this.down.set(entry.provider, entry);
    for (const [provider, past] of history ?? []) this.history.set(provider, past);
  }

  private save(): void {
    const state = { down: [...this.down.values()], history: [...this.history] };
    try {
      if (this.deps.file) writeJsonFile(this.deps.file, state);
    } catch (error) {
      this.deps.log?.(`failover: saving provider state: ${errorMessage(error)}`);
    }
  }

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

  /** Until when `provider` is at a usage limit or budget (switch or not), else undefined. */
  limitedUntil(provider: string): string | undefined {
    const entry = this.down.get(provider);
    if (entry?.reason !== "limit") return undefined;
    // While the switch is on, the probe decides when it is over (`runChecks`).
    const probed = this.enabled() && this.deps.probe;
    if (probed || Date.parse(entry.nextCheckAt) > this.now()) return entry.nextCheckAt;
    this.markUp(provider, "its wait passed");
    return undefined;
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
    const strikes =
      past && past.reason === reason && now - past.upAt < STRIKE_WINDOW_MS ? past.strikes + 1 : 0;
    const wait =
      reason === "limit" && !retryAt
        ? LIMIT_WAIT_MS
        : Math.min(CHECK_FAST_MS * 2 ** strikes, MAX_FIRST_CHECK_MS);
    this.history.set(provider, { upAt: past?.upAt ?? 0, reason, strikes });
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
    this.save();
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
    });
    this.deps.log?.(`failover: ${provider} works again (${why})`);
    this.save();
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
        if (entry.reason === "limit") {
          const answer = await this.deps.probe?.(entry).catch(() => "unknown" as const);
          if (this.down.get(entry.provider) !== entry) continue; // marked again meanwhile
          if (answer === "limited")
            entry.nextCheckAt = new Date(this.now() + LIMIT_WAIT_MS).toISOString();
          else
            this.markUp(entry.provider, answer === "ok" ? "a test call worked" : "its wait passed");
          continue;
        }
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
      this.save();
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
