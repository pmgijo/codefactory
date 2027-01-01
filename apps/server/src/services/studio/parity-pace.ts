/**
 * How many parts of a compare are asked at once, as the model's provider allows: eight while calls
 * succeed; on a throttle (a rate limit, a 429, a ThrottlingException) six, then four, then two, with a short
 * wait before the throttled part is asked again; back up one at a time after a few successes. A
 * throttled part is never a failure, so it never stops the run. Shared by every capability of a
 * compare, as the limit is the provider's, not one capability's: the calls running are counted
 * on the pace itself, so runs side by side never ask more at once than the limit together.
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
  /** Calls running now, across every run that shares this pace. */
  active = 0;
  private streak = 0;
  private throttles = 0;
  /** The runs waiting for room: each is told when a call ends. */
  private readonly waiting = new Set<() => void>();

  /** A run waits for room: `wake` is called whenever a call ends. Answers how to stop waiting. */
  onFree(wake: () => void): () => void {
    this.waiting.add(wake);
    return () => this.waiting.delete(wake);
  }

  /** A call ended: one fewer at once, and every waiting run may start one. */
  release(): void {
    this.active = Math.max(0, this.active - 1);
    for (const wake of [...this.waiting]) wake();
  }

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
 * Run `work` on each item, as many at once as `pace` allows, counted across every run that shares
 * the pace (the capabilities of one compare run side by side). `work` answers true when the call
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
  let mine = 0;
  let waiting = 0;
  await new Promise<void>((resolve) => {
    let over = false;
    let off = () => {};
    const pump = () => {
      if (over) return;
      while (pace.active < pace.limit && queue.length > 0 && !stopped()) {
        const item = queue.shift() as T;
        pace.active += 1;
        mine += 1;
        work(item)
          .catch(() => false)
          .then((throttled) => {
            mine -= 1;
            if (!throttled) {
              pace.ok();
              pace.release();
              return;
            }
            // A throttled item counts as waiting until it is queued again.
            waiting += 1;
            const wait = pace.throttled();
            pace.release();
            return sleep(wait).then(() => {
              waiting -= 1;
              if (!stopped()) queue.unshift(item);
              pump();
            });
          });
      }
      if (mine === 0 && waiting === 0 && (queue.length === 0 || stopped())) {
        over = true;
        off();
        resolve();
      }
    };
    off = pace.onFree(pump);
    pump();
  });
}

/**
 * A gap: a verdict the new stages of a compare look at again, the rule either missing from the
 * new app or done with another outcome. Matches and only-in-new are not gaps.
 */
export const isGap = (result: string): result is "missing" | "different" =>
  result === "missing" || result === "different";
