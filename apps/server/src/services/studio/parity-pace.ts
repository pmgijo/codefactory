import { AsyncResource } from "node:async_hooks";

/**
 * How many parts of a compare are asked at once, as the model's provider allows: the dial's number
 * while calls succeed; on a throttle (a rate limit, a 429, a ThrottlingException) three quarters of
 * it, then half, then a quarter (never below two), with a short
 * wait before the throttled part is asked again; back up one at a time after a few successes. A
 * throttled part is never a failure, so it never stops the run. Shared by every capability of a
 * compare, as the limit is the provider's, not one capability's: the calls running are counted
 * on the pace itself, so runs side by side never ask more at once than the limit together.
 */

export const PACE_MAX = 8;
/** Successes in a row before one more part is asked at once. */
const UP_AFTER = 4;
const WAIT_MIN_MS = 5_000;
const WAIT_MAX_MS = 60_000;

/**
 * How long one part may keep being throttled before it fails. Every call has already tried each
 * agent provider in turn (Claude, then GitHub Copilot) before it reads as throttled, so this is
 * the wait with all of them refusing.
 */
export const THROTTLE_GIVE_UP_MS = 3 * 60_000;

/**
 * Whether a throttled part should be asked again: yes until it has been throttled for
 * `THROTTLE_GIVE_UP_MS` since its first throttle (kept in `first`, by part), then it fails.
 */
export function askAgain(first: Map<string, number>, key: string, now: number): boolean {
  const since = first.get(key) ?? now;
  first.set(key, since);
  return now - since < THROTTLE_GIVE_UP_MS;
}

/** The reason a part that stayed throttled fails with. */
export const gaveUpWhy = (error: string) =>
  `Every agent provider was still refusing it as rate-limited or out of quota for ${THROTTLE_GIVE_UP_MS / 60_000} minutes (${error.slice(0, 300)})`;

/** Whether an error says the provider is throttling, not that the call failed. */
export function isThrottle(error: string): boolean {
  return /\b429\b|rate[ -]?limit|throttl|too many requests|too many tokens|quota exceeded|slow down/i.test(
    error,
  );
}

export class Pace {
  /** The most calls at once: the dial's, read each time so a change holds at once. */
  constructor(private readonly most: () => number = () => PACE_MAX) {
    this.limit = most();
  }
  limit: number;
  /** Calls running now, across every run that shares this pace. */
  active = 0;
  private streak = 0;
  private throttles = 0;
  /** The runs waiting for room: each is told when a call ends. */
  private readonly waiting = new Set<() => void>();
  /** How many calls each waiting run holds now. */
  private readonly loads = new Map<() => void, () => number>();

  /**
   * Each run's fair share of the calls at once: the capabilities compared side by side split
   * them, at least one each, so every one of them makes progress rather than the first two
   * taking every call while the rest wait at "starting its checks".
   */
  share(): number {
    return Math.max(1, Math.ceil(this.limit / Math.max(1, this.waiting.size)));
  }

  /** A run waits for room: `wake` is called whenever a call ends. Answers how to stop waiting. */
  onFree(wake: () => void, load: () => number = () => 0): () => void {
    this.waiting.add(wake);
    this.loads.set(wake, load);
    return () => {
      this.waiting.delete(wake);
      this.loads.delete(wake);
    };
  }

  /** Every waiting run, those holding the fewest calls first. */
  private wakeAll(): void {
    const load = (w: () => void) => this.loads.get(w)?.() ?? 0;
    for (const wake of [...this.waiting].sort((a, b) => load(a) - load(b))) wake();
  }

  /** A call ended: one fewer at once, and every waiting run may start one. */
  release(): void {
    this.active = Math.max(0, this.active - 1);
    this.wakeAll();
  }

  /** A throttled call: fewer at once, and how long to wait before asking it again. */
  throttled(): number {
    this.streak = 0;
    // Three quarters of the most, then half, then a quarter, never below two.
    const most = this.most();
    const steps = [0.75, 0.5, 0.25].map((f) => Math.max(2, Math.round(most * f)));
    this.limit = steps.find((n) => n < Math.min(this.limit, most)) ?? 2;
    this.throttles += 1;
    return Math.min(WAIT_MAX_MS, WAIT_MIN_MS * 2 ** Math.min(this.throttles - 1, 4));
  }

  /** A call that went through: after a few in a row, one more at once. */
  ok(): void {
    this.throttles = 0;
    this.streak += 1;
    if (this.streak >= UP_AFTER && this.limit < this.most()) {
      this.limit += 1;
      this.streak = 0;
    }
  }

  /** The dial moved: up takes effect as calls succeed, down at once. */
  retune(): void {
    const most = this.most();
    this.limit = this.throttles === 0 ? most : Math.min(this.limit, most);
    this.wakeAll();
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
  // Work started later runs in this run's own context, not in that of the run whose finished call
  // woke it, so each call still knows which capability it belongs to (`inUnit`).
  const start = AsyncResource.bind((item: T) => work(item));
  await new Promise<void>((resolve) => {
    let over = false;
    let off = () => {};
    const pump = () => {
      if (over) return;
      while (pace.active < pace.limit && mine < pace.share() && queue.length > 0 && !stopped()) {
        const item = queue.shift() as T;
        pace.active += 1;
        mine += 1;
        start(item)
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
    off = pace.onFree(pump, () => mine);
    pump();
  });
}

/**
 * A gap: a verdict the new stages of a compare look at again, the rule either missing from the
 * new app or done with another outcome. Matches and only-in-new are not gaps.
 */
export const isGap = (result: string): result is "missing" | "different" =>
  result === "missing" || result === "different";

/**
 * Run `work` on each item in order, as many side by side as `limit()` says when each starts, so
 * the dial holds without a restart: up starts more at once (`wake`), down lets the running ones
 * finish first. `listen` hands out the wake. Like `eachLimited`, the first error is thrown, once
 * the pieces already running are done.
 */
export async function eachDialed<T>(
  items: T[],
  limit: () => number,
  work: (item: T) => Promise<void>,
  listen?: (wake: () => void) => void,
): Promise<void> {
  let next = 0;
  let running = 0;
  // The first error: nothing new starts, and it is thrown once the running ones are done.
  let failed: { error: unknown } | null = null;
  await new Promise<void>((resolve, reject) => {
    const pump = () => {
      while (!failed && running < Math.max(1, limit()) && next < items.length) {
        const item = items[next++] as T;
        running += 1;
        work(item).then(
          () => {
            running -= 1;
            pump();
          },
          (error: unknown) => {
            running -= 1;
            failed ??= { error };
            pump();
          },
        );
      }
      if (running > 0) return;
      if (failed) reject(failed.error);
      else if (next >= items.length) resolve();
    };
    listen?.(pump);
    pump();
  });
}
