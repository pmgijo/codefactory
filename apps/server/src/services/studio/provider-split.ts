import type { StudioJobProviders } from "@codefactory/contracts";

/**
 * Spreads a compare's agent calls over the providers the dial switches on, each up to its own
 * number at once. A provider at a usage limit or budget (the failover heartbeat marks it down and
 * brings it back) hands its share to the others, so the compare goes on at the same speed.
 */
export class ProviderSplit {
  private readonly running = new Map<string, number>();
  /** The provider each unit was given. */
  private readonly units = new Map<string, string>();

  constructor(
    private readonly providers: () => StudioJobProviders,
    private readonly isDown: (provider: string) => boolean = () => false,
  ) {}

  /** The providers switched on, with the calls each may have at once now. */
  private caps(): Map<string, number> {
    const on = Object.entries(this.providers()).filter(([, d]) => d.on);
    const up = on.filter(([p]) => !this.isDown(p));
    // Every provider switched on is down: try them anyway, the failover may be out of date.
    const use = up.length > 0 ? up : on;
    const spare = on
      .filter(([p]) => !use.some(([u]) => u === p))
      .reduce((n, [, d]) => n + d.calls, 0);
    return new Map(use.map(([p, d], i) => [p, d.calls + (i === 0 ? spare : 0)]));
  }

  /** Every call the dial allows at once, across the providers switched on. */
  total(): number {
    return Object.values(this.providers())
      .filter((d) => d.on)
      .reduce((n, d) => n + d.calls, 0);
  }

  /** The providers switched on (the others are never asked). */
  allowed(): string[] {
    return Object.entries(this.providers())
      .filter(([, d]) => d.on)
      .map(([p]) => p);
  }

  /**
   * The provider for the next call, counted as running. A call of a `unit` (a capability, a part
   * of the code) goes to the provider that unit was given, so the provider's prompt cache stays
   * warm; it spills to another only while that one is full, down or switched off. A unit's first
   * call gives it the provider with fewest units for its number; a call of no unit goes to the one
   * with the most room.
   */
  take(unit?: string): string | null {
    const caps = this.caps();
    const room = (p: string) => (caps.get(p) ?? 0) - (this.running.get(p) ?? 0);
    let pick: string | null = null;
    if (unit) {
      const own = this.units.get(unit);
      if (own && caps.has(own)) {
        if (room(own) > 0) pick = own;
      } else {
        const given = this.give(caps);
        if (given) {
          this.units.set(unit, given);
          if (room(given) > 0) pick = given;
        }
      }
    }
    if (!pick) {
      let most = Number.NEGATIVE_INFINITY;
      for (const p of caps.keys())
        if (room(p) > most) {
          pick = p;
          most = room(p);
        }
    }
    if (pick) this.running.set(pick, (this.running.get(pick) ?? 0) + 1);
    return pick;
  }

  /** The provider a new unit is given: the fewest units for its number of calls. */
  private give(caps: Map<string, number>): string | null {
    const count = new Map<string, number>();
    for (const p of this.units.values()) count.set(p, (count.get(p) ?? 0) + 1);
    let best: string | null = null;
    let load = Number.POSITIVE_INFINITY;
    for (const [p, cap] of caps) {
      const l = (count.get(p) ?? 0) / Math.max(1, cap);
      if (l < load) {
        best = p;
        load = l;
      }
    }
    return best;
  }

  /** Give `unit` its provider now, if it has none, so it shows before its first call. */
  assign(unit: string): string | null {
    const own = this.units.get(unit);
    const caps = this.caps();
    if (own && caps.has(own)) return own;
    const given = this.give(caps);
    if (given) this.units.set(unit, given);
    return given;
  }

  /** The provider `unit` was given, if it was given one. */
  providerOf(unit: string): string | null {
    return this.units.get(unit) ?? null;
  }

  /** A call on `provider` ended. */
  release(provider: string): void {
    this.running.set(provider, Math.max(0, (this.running.get(provider) ?? 0) - 1));
  }
}
