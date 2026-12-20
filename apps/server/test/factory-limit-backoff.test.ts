import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  AT_USAGE_LIMIT,
  PROVIDER_FAILURE_BACKOFF_MS,
  ProviderAvailability,
} from "../src/services/factory/availability";
import { lastTurnError } from "../src/services/factory/failure-detail";
import {
  LIMIT_FIRST_CHECK_MS,
  MAX_LIMIT_WAIT_MS,
  ProviderHealth,
} from "../src/services/providers/failover-health";
import type { RunnerPort } from "../src/services/runner-port";

// Factory item LCO-1090: a Portkey budget (412, no reset time) backed Claude off for a fixed
// 30 minutes, after which new work went back to Claude and failed again. A limit no one can see
// the end of now waits longer each time it comes back, in one place for agent sessions and the
// factory, and a restart keeps it.

const MIN = 60_000;
const T0 = Date.parse("2026-12-20T04:00:00.000Z");

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function availability(file?: string) {
  let now = T0;
  const runner = { isConnected: () => false } as unknown as RunnerPort;
  const limits = new ProviderHealth({
    enabled: () => false,
    check: async () => true,
    now: () => now,
    ...(file ? { file } : {}),
  });
  const a = new ProviderAvailability({ runner, now: () => new Date(now), limits });
  const until = () => Date.parse(a.unavailable("claude")?.until ?? "") - now;
  return {
    a,
    until,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("a usage limit with no reset time, in the factory", () => {
  it("backs the provider off longer each time it comes back soon, up to 8 hours", () => {
    const { a, until, advance } = availability();
    a.markFailed("claude", AT_USAGE_LIMIT, null);
    expect(until()).toBe(LIMIT_FIRST_CHECK_MS);
    // More sessions failing while it is backed off don't stretch it.
    advance(10 * MIN);
    a.markFailed("claude", AT_USAGE_LIMIT, null);
    expect(until()).toBe(20 * MIN);
    const lengths: number[] = [];
    for (let i = 0; i < 6; i++) {
      advance(until() + 5 * MIN);
      expect(a.unavailable("claude")).toBeNull();
      a.markFailed("claude", AT_USAGE_LIMIT, null);
      lengths.push(until());
    }
    expect(lengths).toEqual([60, 120, 240, 480, 480, 480].map((m) => m * MIN));
    expect(MAX_LIMIT_WAIT_MS).toBe(480 * MIN);
  });

  it("keeps the pause across a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-health-"));
    dirs.push(dir);
    const file = join(dir, "provider-health.json");
    const first = availability(file);
    first.a.markFailed("claude", AT_USAGE_LIMIT, null);
    const restarted = availability(file);
    expect(restarted.a.unavailable("claude")).toMatchObject({ reason: AT_USAGE_LIMIT });
    expect(restarted.until()).toBe(LIMIT_FIRST_CHECK_MS);
  });

  it("keeps a known reset time, and other failures at the fixed while", () => {
    const { a, until, advance } = availability();
    a.markFailed("claude", AT_USAGE_LIMIT, new Date(T0 + 3 * 60 * MIN).toISOString());
    expect(until()).toBe(3 * 60 * MIN);
    advance(until() + MIN);
    a.markFailed("claude", "failing to start", null);
    expect(until()).toBe(PROVIDER_FAILURE_BACKOFF_MS);
  });

  it("stays backed off when a person retries or checks now (only sign-ins are tried again)", () => {
    const { a } = availability();
    a.markFailed("claude", AT_USAGE_LIMIT, null);
    a.recheck("claude");
    a.recheck();
    expect(a.unavailable("claude")).toMatchObject({ reason: AT_USAGE_LIMIT });
  });
});

describe("a usage limit with no reset time, in failover", () => {
  const live: ProviderHealth[] = [];
  afterEach(() => {
    for (const h of live.splice(0)) h.stop();
  });

  it("waits half an hour before its first check, and twice as long when it comes back soon", () => {
    let now = T0;
    const h = new ProviderHealth({ enabled: () => true, check: async () => true, now: () => now });
    live.push(h);
    const firstCheck = () => Date.parse(h.status().down[0]?.nextCheckAt ?? "") - now;
    h.markDown("claude", "limit", "412 Budget exhausted");
    expect(firstCheck()).toBe(LIMIT_FIRST_CHECK_MS);
    // Another session failing on it meanwhile: same schedule, no strike.
    now += 5 * MIN;
    h.markDown("claude", "limit", "412 Budget exhausted");
    expect(firstCheck()).toBe(LIMIT_FIRST_CHECK_MS - 5 * MIN);
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      h.markUp("claude", "checks passed");
      now += 10 * MIN;
      h.markDown("claude", "limit", "412 Budget exhausted");
      waits.push(firstCheck());
    }
    expect(waits).toEqual([60, 120, 240, 480, 480, 480].map((m) => m * MIN));
    expect(MAX_LIMIT_WAIT_MS).toBe(480 * MIN);
  });

  it("never checks a limit (no check sees a budget): it comes back when its wait has passed", async () => {
    let now = T0;
    let checks = 0;
    const h = new ProviderHealth({
      enabled: () => true,
      check: async () => {
        checks += 1;
        return true;
      },
      now: () => now,
    });
    live.push(h);
    h.markDown("claude", "limit", "412 Budget exhausted");
    now += LIMIT_FIRST_CHECK_MS - MIN;
    await h.runChecks();
    expect(h.isDown("claude")).toBe(true);
    now += 2 * MIN;
    await h.runChecks();
    expect(h.isDown("claude")).toBe(false);
    expect(checks).toBe(0);
  });

  it("keeps the quick first check for a rejected key", () => {
    const now = T0;
    const h = new ProviderHealth({ enabled: () => true, check: async () => true, now: () => now });
    live.push(h);
    h.markDown("claude", "key", "401");
    expect(Date.parse(h.status().down[0]?.nextCheckAt ?? "") - now).toBe(MIN);
  });
});

describe("why a factory session failed", () => {
  const session = { id: "s1", startError: null } as unknown as Session;
  const repo = (error: { message: string; detail?: string }) => ({
    rootTurnIds: () => ["u1"],
    turn: () => ({ status: "failed", error }) as never,
  });

  it("says what an agent that exited printed last, without anything like a credential", () => {
    const detail = [
      "Starting Copilot",
      "Error: unable to get local issuer certificate (token=ghp_abcdefghijklmnopqrstuvwxyz1234)",
      "",
    ].join("\n");
    expect(
      lastTurnError(repo({ message: "GitHub Copilot exited (code 1)", detail }), session),
    ).toBe(
      "GitHub Copilot exited (code 1): Error: unable to get local issuer certificate (token [redacted]",
    );
  });

  it("keeps the message alone when the agent didn't just exit", () => {
    expect(
      lastTurnError(repo({ message: "API Error: 401 Invalid API key.", detail: "x" }), session),
    ).toBe("API Error: 401 Invalid API key");
  });
});
