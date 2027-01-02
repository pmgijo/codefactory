import type { StudioJobProviders } from "@codefactory/contracts";

/**
 * Spreads a compare's agent calls over the providers the dial switches on, each up to its own
 * number at once. A provider at a usage limit or budget (the failover heartbeat marks it down and
 * brings it back) hands its share to the others, so the compare goes on at the same speed.
 */
export class ProviderSplit {
  private readonly running = new Map<string, number>();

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

  /** The provider for the next call: the one with the most room, counted as running. */
  take(): string | null {
    let best: string | null = null;
    let room = Number.NEGATIVE_INFINITY;
    for (const [p, cap] of this.caps()) {
      const free = cap - (this.running.get(p) ?? 0);
      if (free > room) {
        best = p;
        room = free;
      }
    }
    if (best) this.running.set(best, (this.running.get(best) ?? 0) + 1);
    return best;
  }

  /** A call on `provider` ended. */
  release(provider: string): void {
    this.running.set(provider, Math.max(0, (this.running.get(provider) ?? 0) - 1));
  }
}
