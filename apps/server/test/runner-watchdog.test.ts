import { describe, expect, it } from "vitest";
import {
  RunnerWatchdog,
  type RunnerWatchdogOptions,
  withinReplaceGrace,
} from "../src/runner/watchdog";

/**
 * A runner can stop answering while its connection stays open: then every command times out and
 * nothing recovers. The watchdog's bookkeeping, on a fake clock.
 */

const OPTS: RunnerWatchdogOptions = {
  pingEveryMs: 15_000,
  silentAfterMs: 90_000,
  stuckAfterMs: 300_000,
  stuckTimeouts: 3,
  replaceAfterMs: 120_000,
};

function watchdogAt(start = 1_000_000) {
  let now = start;
  const watchdog = new RunnerWatchdog(OPTS, () => now);
  return {
    watchdog,
    /** Move the clock on; each ping interval runs the check and pings, as the client does. */
    pass: (ms: number, opts: { answered?: boolean } = {}) => {
      const verdicts: (string | null)[] = [];
      for (let t = 0; t < ms; t += OPTS.pingEveryMs) {
        now += OPTS.pingEveryMs;
        verdicts.push(watchdog.check());
        watchdog.pinged();
        if (opts.answered) watchdog.heard();
      }
      return verdicts.filter(Boolean);
    },
    jump: (ms: number) => {
      now += ms;
    },
  };
}

describe("RunnerWatchdog", () => {
  it("finds a runner silent once a ping went unanswered for the limit, never before", () => {
    const { pass } = watchdogAt();
    expect(pass(10 * 60_000, { answered: true })).toEqual([]);
    expect(pass(OPTS.silentAfterMs)).toEqual([]);
    expect(pass(OPTS.pingEveryMs)).toEqual(["silent"]);
  });

  it("starts over after the computer slept instead of calling the runner silent", () => {
    const { watchdog, pass, jump } = watchdogAt();
    pass(OPTS.pingEveryMs); // a ping out, then the lid closes
    jump(8 * 60 * 60_000);
    expect(watchdog.check()).toBeNull();
    expect(pass(OPTS.silentAfterMs - OPTS.pingEveryMs)).toEqual([]);
  });

  it("finds a runner stuck after timeouts in a row with nothing answered for the limit", () => {
    const { watchdog, jump } = watchdogAt();
    jump(60_000);
    expect(watchdog.timedOut()).toBeNull();
    expect(watchdog.timedOut()).toBeNull();
    // Three timeouts, but the last answer was only a minute ago.
    expect(watchdog.timedOut()).toBeNull();
    jump(OPTS.stuckAfterMs);
    expect(watchdog.timedOut()).toBe("stuck");
  });

  it("an answer clears the timeouts, and a timeout that ran late from a sleep doesn't count", () => {
    const { watchdog, jump } = watchdogAt();
    jump(OPTS.stuckAfterMs);
    watchdog.timedOut();
    watchdog.timedOut();
    watchdog.answered();
    expect(watchdog.timedOut()).toBeNull();
    expect(watchdog.timedOut()).toBeNull();
    jump(OPTS.stuckAfterMs);
    // Its deadline passed while the computer slept: everything starts over.
    expect(watchdog.timedOut(60 * 60_000)).toBeNull();
    expect(watchdog.timedOut()).toBeNull();
    expect(watchdog.timedOut()).toBeNull();
    expect(watchdog.timedOut()).toBeNull();
  });
});

describe("waiting for a silent runner before replacing it", () => {
  const grace = { pid: 42, until: 1_000_000 };

  it("waits for the same live runner until its grace runs out", () => {
    expect(withinReplaceGrace(grace, { pid: 42 }, true, 999_999)).toBe(true);
    expect(withinReplaceGrace(grace, { pid: 42 }, true, 1_000_000)).toBe(false);
  });

  it("never waits for another runner, a dead one, or without a silent drop", () => {
    expect(withinReplaceGrace(grace, { pid: 43 }, true, 0)).toBe(false);
    expect(withinReplaceGrace(grace, { pid: 42 }, false, 0)).toBe(false);
    expect(withinReplaceGrace(grace, undefined, true, 0)).toBe(false);
    expect(withinReplaceGrace(undefined, { pid: 42 }, true, 0)).toBe(false);
  });
});
