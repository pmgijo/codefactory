/**
 * How many parts of a compare are asked at once, as the model's provider allows: eight while calls
 * succeed; on a throttle (a rate limit, a 429, a ThrottlingException) six, then four, then two, with a short
 * wait before the throttled part is asked again; back up one at a time after a few successes. A
 * throttled part is never a failure, so it never stops the run. Shared by every capability of a
 * compare, as the limit is the provider's, not one capability's.
 */

export const PACE_MAX = 8;
const STEPS = [8, 6, 4, 2] as const;
/** Successes in a row before one more part is asked at once. */
const UP_AFTER = 4;
const WAIT_MIN_MS = 5_000;
const WAIT_MAX_MS = 60_000;

/** Whether an error says the provider is throttling, not that the call failed. */
export function isThrottle(error: string): boolean {
  return /\b429\b|rate[ -]?limit|throttl|too many requests|too many tokens|quota exceeded|slow down/i.test(
    error,
  );
}

export class Pace {
  limit: number = PACE_MAX;
  private streak = 0;
  private throttles = 0;

  /** A throttled call: fewer at once, and how long to wait before asking it again. */
  throttled(): number {
    this.streak = 0;
    this.limit = STEPS.find((s) => s < this.limit) ?? 2;
    this.throttles += 1;
    return Math.min(WAIT_MAX_MS, WAIT_MIN_MS * 2 ** Math.min(this.throttles - 1, 4));
  }

  /** A call that went through: after a few in a row, one more at once. */
  ok(): void {
    this.throttles = 0;
    this.streak += 1;
    if (this.streak >= UP_AFTER && this.limit < PACE_MAX) {
      this.limit += 1;
      this.streak = 0;
    }
  }
}

/**
 * Run `work` on each item, as many at once as `pace` allows. `work` answers true when the call
 * was throttled: the item waits and is asked again. Stops starting new work once `stopped`.
 */
export async function eachPaced<T>(
  items: T[],
  pace: Pace,
  stopped: () => boolean,
  work: (item: T) => Promise<boolean>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<void> {
  const queue = [...items];
  let active = 0;
  let waiting = 0;
  await new Promise<void>((resolve) => {
    const pump = () => {
      while (active < pace.limit && queue.length > 0 && !stopped()) {
        const item = queue.shift() as T;
        active += 1;
        work(item)
          .catch(() => false)
          .then((throttled) => {
            active -= 1;
            if (!throttled) {
              pace.ok();
              return;
            }
            waiting += 1;
            return sleep(pace.throttled()).then(() => {
              waiting -= 1;
              if (!stopped()) queue.unshift(item);
            });
          })
          .finally(pump);
      }
      if (active === 0 && waiting === 0 && (queue.length === 0 || stopped())) resolve();
    };
    pump();
  });
}

/**
 * A gap: a verdict the new stages of a compare look at again, the rule either missing from the
 * new app or done with another outcome. Matches and only-in-new are not gaps.
 */
export const isGap = (result: string): result is "missing" | "different" =>
  result === "missing" || result === "different";
