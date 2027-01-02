import { describe, expect, it } from "vitest";
import {
  askAgain,
  eachPaced,
  gaveUpWhy,
  isThrottle,
  Pace,
  THROTTLE_GIVE_UP_MS,
} from "../src/services/studio/parity-pace";

/** The compare asks eight parts at once, slows on a throttle, asks the throttled part again. */

describe("the compare's pace", () => {
  it("tells a throttle from a failure", () => {
    expect(isThrottle("ThrottlingException: Too many requests, please wait")).toBe(true);
    expect(isThrottle("HTTP 429 from the gateway")).toBe(true);
    expect(isThrottle("Rate limit reached for model")).toBe(true);
    expect(isThrottle("The agent's answer couldn't be read (no JSON object found)")).toBe(false);
  });

  it("drops to six, four, then two on throttles, and climbs back after successes", () => {
    const pace = new Pace();
    expect(pace.limit).toBe(8);
    pace.throttled();
    expect(pace.limit).toBe(6);
    pace.throttled();
    expect(pace.limit).toBe(4);
    pace.throttled();
    expect(pace.limit).toBe(2);
    pace.throttled();
    expect(pace.limit).toBe(2);
    for (let i = 0; i < 8; i++) pace.ok();
    expect(pace.limit).toBe(4);
  });

  it("asks a throttled item again rather than dropping it, never more at once than allowed", async () => {
    const pace = new Pace();
    let running = 0;
    let most = 0;
    const tries = new Map<number, number>();
    const done: number[] = [];
    await eachPaced(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      pace,
      () => false,
      async (n) => {
        running += 1;
        most = Math.max(most, running);
        await Promise.resolve();
        running -= 1;
        const t = (tries.get(n) ?? 0) + 1;
        tries.set(n, t);
        // Item 3 is throttled twice before it goes through.
        if (n === 3 && t < 3) return true;
        done.push(n);
        return false;
      },
      async () => {},
    );
    expect(done.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(tries.get(3)).toBe(3);
    expect(most).toBeLessThanOrEqual(8);
  });

  it("holds the limit across several runs sharing one pace", async () => {
    const pace = new Pace();
    let running = 0;
    let most = 0;
    const run = (items: number[]) =>
      eachPaced(
        items,
        pace,
        () => false,
        async () => {
          running += 1;
          most = Math.max(most, running);
          await new Promise<void>((r) => setImmediate(r));
          running -= 1;
          return false;
        },
      );
    const items = Array.from({ length: 10 }, (_, i) => i);
    await Promise.all([run(items), run(items), run(items)]);
    expect(most).toBe(8);
    expect(pace.active).toBe(0);
  });

  it("tells each waiting run when a call ends, until it stops waiting", () => {
    const pace = new Pace();
    let woken = 0;
    const off = pace.onFree(() => {
      woken += 1;
    });
    pace.active = 1;
    pace.release();
    off();
    pace.release();
    expect(woken).toBe(1);
    expect(pace.active).toBe(0);
  });
});

describe("a part that stays throttled", () => {
  it("is asked again for 3 minutes from its first throttle, then fails", () => {
    const first = new Map<string, number>();
    expect(askAgain(first, "part-1", 1_000)).toBe(true);
    expect(askAgain(first, "part-1", 1_000 + THROTTLE_GIVE_UP_MS - 1)).toBe(true);
    expect(askAgain(first, "part-2", 1_000 + THROTTLE_GIVE_UP_MS)).toBe(true);
    expect(askAgain(first, "part-1", 1_000 + THROTTLE_GIVE_UP_MS)).toBe(false);
    expect(gaveUpWhy("429 Too Many Requests")).toContain("for 3 minutes");
  });
});

describe("capabilities compared side by side", () => {
  it("each get calls, though the first started with every call", async () => {
    const pace = new Pace(() => 8);
    const running = new Map<number, number>();
    const gates: (() => void)[] = [];
    const runs = [1, 2, 3, 4, 5, 6].map((cap) =>
      eachPaced(
        Array.from({ length: 20 }, (_, i) => i),
        pace,
        () => false,
        () =>
          new Promise<boolean>((r) => {
            running.set(cap, (running.get(cap) ?? 0) + 1);
            gates.push(() => {
              running.set(cap, (running.get(cap) ?? 0) - 1);
              r(false);
            });
          }),
      ),
    );
    // The first six calls to end hand their room to the capabilities with none.
    for (let i = 0; i < 6; i++) {
      gates.shift()?.();
      await new Promise((r) => setImmediate(r));
    }
    const started = [1, 2, 3, 4, 5, 6].filter((c) => (running.get(c) ?? 0) > 0);
    expect(started).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...running.values()].reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(8);
    while (gates.length) {
      gates.shift()?.();
      await new Promise((r) => setImmediate(r));
    }
    await Promise.all(runs);
  });
});
