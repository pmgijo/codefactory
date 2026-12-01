import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AgentEvent,
  agentEventToNewEvent,
  type ProviderBudgetInit,
  type Usage,
} from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { providerPeriod } from "../src/services/usage/provider-budgets";
import { UsageService } from "../src/services/usage/usage-service";
import { sampleSession } from "./helpers";
import { removeTree } from "./support/remove-tree";

// 2026-11-30 is a Monday.
let dir: string;
let database: Database;
let store: EventStore;
let usage: UsageService;
let now = 0;
let turnSeq = 0;

/** Pin the clock (events are stamped with it) and the service's `now`. */
function at(iso: string) {
  now = Date.parse(iso);
  vi.setSystemTime(now);
}

function emit(sessionId: string, ...events: AgentEvent[]) {
  store.append(events.map((e) => agentEventToNewEvent(sessionId, e)));
}

function turn(sessionId: string, report: Usage) {
  const turnId = `u${++turnSeq}`;
  emit(
    sessionId,
    { type: "turn.started", threadId: "t", turnId },
    { type: "usage.updated", threadId: "t", turnId, usage: report },
    { type: "turn.completed", threadId: "t", turnId },
  );
}

function budget(init: Partial<ProviderBudgetInit> & { id: string }): ProviderBudgetInit {
  return { provider: "claude", unit: "usd", limit: 360, period: "weekly", ...init };
}

function used(id: string) {
  return usage.providerBudgetStatuses().find((s) => s.budget.id === id);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-11-20T12:00:00.000Z");
  dir = mkdtempSync(join(tmpdir(), "codefactory-pbudget-"));
  database = openDatabase(join(dir, "codefactory.db"));
  store = new EventStore(database.db);
  usage = new UsageService({
    db: database.db,
    store,
    settingsFile: join(dir, "usage-settings.json"),
    providerName: (id) => ({ claude: "Claude", copilot: "GitHub Copilot" })[id] ?? id,
    now: () => now,
  });
  startSession("c1", "claude", "m");
  startSession("g1", "copilot", "m");
});

function startSession(id: string, provider: string, model: string) {
  store.append([
    {
      type: "session.created",
      sessionId: id,
      payload: { session: { ...sampleSession, id, provider, model } },
    },
  ]);
  emit(id, { type: "thread.started", thread: { id: "t" } });
}

/** A turn that reports no usage at all: it still counts as one request. */
function bareTurn(sessionId: string) {
  const turnId = `u${++turnSeq}`;
  emit(
    sessionId,
    { type: "turn.started", threadId: "t", turnId },
    { type: "turn.completed", threadId: "t", turnId },
  );
}

afterEach(async () => {
  usage.stop();
  database.close();
  await removeTree(dir);
  vi.useRealTimers();
});

describe("provider budget periods", () => {
  it("runs weeks Monday to Sunday and months by the calendar", () => {
    expect(providerPeriod("weekly", "2026-11-30")).toEqual({
      start: "2026-11-30",
      end: "2026-12-06",
    });
    expect(providerPeriod("weekly", "2026-12-06")).toEqual({
      start: "2026-11-30",
      end: "2026-12-06",
    });
    expect(providerPeriod("weekly", "2026-11-29").start).toBe("2026-11-23");
    expect(providerPeriod("weekly", "2027-01-01")).toEqual({
      start: "2026-12-28",
      end: "2027-01-03",
    });
    expect(providerPeriod("monthly", "2026-12-31")).toEqual({
      start: "2026-12-01",
      end: "2026-12-31",
    });
    expect(providerPeriod("monthly", "2028-02-10").end).toBe("2028-02-29");
  });

  it("starts the week at Monday 00:00 in the usage timezone", () => {
    usage.saveSettings({
      timezone: "America/New_York",
      providerBudgets: [budget({ id: "wk", unit: "requests", limit: 10 })],
    });
    // Monday 2026-11-30 00:00 in New York is 05:00 UTC.
    at("2026-11-30T04:59:59.000Z");
    turn("c1", { inputTokens: 1, outputTokens: 1, costUsd: 1 });
    expect(used("wk")).toMatchObject({ periodStart: "2026-11-23", used: 1 });
    at("2026-11-30T05:00:00.000Z");
    turn("c1", { inputTokens: 1, outputTokens: 1, costUsd: 1 });
    expect(used("wk")).toMatchObject({
      periodStart: "2026-11-30",
      periodEnd: "2026-12-06",
      used: 1,
    });
  });

  it("starts the month on the 1st at 00:00", () => {
    usage.saveSettings({
      timezone: "UTC",
      providerBudgets: [budget({ id: "mo", unit: "usd", period: "monthly", limit: 100 })],
    });
    at("2026-11-30T23:59:59.000Z");
    turn("c1", { costUsd: 7, inputTokens: 1 });
    at("2026-12-01T00:00:00.000Z");
    turn("c1", { costUsd: 2, inputTokens: 1 });
    expect(used("mo")).toMatchObject({ periodStart: "2026-12-01", used: 2 });
  });
});

describe("provider budget aggregate", () => {
  it("counts each unit per provider in its own period", () => {
    usage.saveSettings({
      timezone: "UTC",
      providerBudgets: [
        budget({ id: "c-usd", unit: "usd", limit: 360 }),
        budget({ id: "c-req", unit: "requests", limit: 10 }),
        budget({ id: "g-mo", provider: "copilot", unit: "tokens", limit: 1500, period: "monthly" }),
        budget({ id: "g-wk", provider: "copilot", unit: "tokens", limit: 1500 }),
      ],
    });
    at("2026-11-29T23:59:59.000Z"); // Sunday: last week, November.
    turn("c1", { inputTokens: 10, outputTokens: 10, costUsd: 100 });
    turn("g1", { inputTokens: 1000, outputTokens: 2000, cachedInputTokens: 5000 });
    at("2026-11-30T00:00:00.000Z"); // Monday: this week, still November.
    turn("c1", { inputTokens: 10, outputTokens: 10, costUsd: 50 });
    turn("g1", { inputTokens: 500, outputTokens: 500, cachedInputTokens: 9000 });
    at("2026-12-01T00:00:00.000Z"); // This week and December.
    turn("g1", { inputTokens: 100, outputTokens: 100, cacheWriteTokens: 700 });
    at("2026-12-02T12:00:00.000Z");

    expect(used("c-usd")).toMatchObject({
      providerName: "Claude",
      used: 50,
      percent: 13.9,
      state: "ok",
      estimated: false,
    });
    expect(used("c-req")).toMatchObject({ used: 1, state: "ok" });
    // Cache reads and writes are not tokens here: input + output only.
    expect(used("g-mo")).toMatchObject({ providerName: "GitHub Copilot", used: 200 });
    expect(used("g-wk")).toMatchObject({ used: 1200, percent: 80, state: "warning" });
    expect(usage.budgets().providers).toHaveLength(4);
  });

  it("reuses the figures briefly, then reads the ledger again", () => {
    usage.saveSettings({
      timezone: "UTC",
      providerBudgets: [budget({ id: "c", unit: "requests", limit: 10 })],
    });
    at("2026-12-02T12:00:00.000Z");
    expect(used("c")?.used).toBe(0);
    turn("c1", { inputTokens: 1 });
    expect(used("c")?.used).toBe(0);
    at("2026-12-02T12:00:11.000Z");
    expect(used("c")?.used).toBe(1);
  });
});

describe("provider budget alerts", () => {
  it("warns and reports the overrun once per period", async () => {
    usage.saveSettings({
      timezone: "UTC",
      providerBudgets: [budget({ id: "c", limit: 100, warnAtPercent: 50 })],
    });
    at("2026-12-01T10:00:00.000Z");
    turn("c1", { inputTokens: 1, costUsd: 60 });
    const warned = await usage.checkAlerts();
    expect(warned.map((i) => i.id)).toEqual(["inbox:usage:provider-budget:c:2026-11-30:warning"]);
    expect(warned[0]?.title).toBe("Weekly Claude budget at 60%: $60.00 of $100.00");
    expect(warned[0]?.body).toContain("API-equivalent");

    at("2026-12-01T10:01:00.000Z");
    turn("c1", { inputTokens: 1, costUsd: 10 });
    at("2026-12-01T10:02:00.000Z");
    expect(await usage.checkAlerts()).toEqual([]);

    turn("c1", { inputTokens: 1, costUsd: 40 });
    at("2026-12-01T10:03:00.000Z");
    const over = await usage.checkAlerts();
    expect(over.map((i) => [i.id, i.priority])).toEqual([
      ["inbox:usage:provider-budget:c:2026-11-30:exceeded", "high"],
    ]);
    at("2026-12-01T10:04:00.000Z");
    expect(await usage.checkAlerts()).toEqual([]);

    // A new week starts from nothing and can warn again.
    at("2026-12-07T09:00:00.000Z");
    turn("c1", { inputTokens: 1, costUsd: 55 });
    at("2026-12-07T09:01:00.000Z");
    expect((await usage.checkAlerts()).map((i) => i.id)).toEqual([
      "inbox:usage:provider-budget:c:2026-12-07:warning",
    ]);
  });

  it("raises nothing for a disabled budget", async () => {
    usage.saveSettings({
      timezone: "UTC",
      providerBudgets: [budget({ id: "c", limit: 1, enabled: false })],
    });
    at("2026-12-01T10:00:00.000Z");
    turn("c1", { inputTokens: 1, costUsd: 5 });
    at("2026-12-01T10:01:00.000Z");
    expect(used("c")?.state).toBe("exceeded");
    expect(await usage.checkAlerts()).toEqual([]);
  });
});

describe("credits", () => {
  const multiplier = (model: string, value: number) => ({
    provider: "copilot",
    model,
    multiplier: value,
    asOf: "2026-12-01",
  });

  it("weights each request by its model's multiplier, 1 without one", () => {
    usage.saveSettings({
      timezone: "UTC",
      providerBudgets: [
        budget({ id: "cr", provider: "copilot", unit: "credits", limit: 100, period: "monthly" }),
        budget({ id: "rq", provider: "copilot", unit: "requests", limit: 100, period: "monthly" }),
      ],
      multipliers: [
        multiplier("gpt-5-mini", 0),
        multiplier("claude-sonnet", 1),
        multiplier("claude-opus", 10),
        multiplier("gemini-flash", 0.33),
      ],
    });
    at("2026-12-01T10:00:00.000Z");
    startSession("g-mini", "copilot", "gpt-5-mini");
    startSession("g-opus", "copilot", "claude-opus-4-5"); // prefix match on `claude-opus`
    startSession("g-flash", "copilot", "gemini-flash");
    startSession("g-new", "copilot", "o9-preview"); // no multiplier yet
    turn("g-mini", { inputTokens: 5000 });
    turn("g-mini", { inputTokens: 5000 });
    turn("g-opus", { inputTokens: 1 });
    bareTurn("g-flash");
    bareTurn("g-flash");
    bareTurn("g-flash");
    turn("g-new", { inputTokens: 1 });
    turn("g1", { inputTokens: 1 }); // model "m", also missing
    turn("c1", { inputTokens: 1 }); // another provider: not counted
    at("2026-12-01T10:01:00.000Z");
    expect(used("cr")).toMatchObject({
      used: 0 + 0 + 10 + 0.99 + 1 + 1,
      unmultipliedModels: ["m", "o9-preview"],
    });
    expect(used("rq")).toMatchObject({ used: 8, unmultipliedModels: [] });
  });

  it("counts one request per turn, however many usage reports it sends", () => {
    usage.saveSettings({
      timezone: "UTC",
      providerBudgets: [budget({ id: "cr", provider: "copilot", unit: "credits", limit: 10 })],
      multipliers: [multiplier("m", 2)],
    });
    at("2026-12-01T10:00:00.000Z");
    emit(
      "g1",
      { type: "turn.started", threadId: "t", turnId: "big" },
      { type: "usage.updated", threadId: "t", turnId: "big", usage: { inputTokens: 10 } },
      { type: "usage.updated", threadId: "t", turnId: "big", usage: { inputTokens: 90 } },
      { type: "usage.updated", threadId: "t", turnId: "big", usage: { inputTokens: 400 } },
      { type: "turn.completed", threadId: "t", turnId: "big" },
    );
    bareTurn("g1");
    at("2026-12-01T10:01:00.000Z");
    expect(used("cr")).toMatchObject({ used: 4, unmultipliedModels: [] });
  });
});
