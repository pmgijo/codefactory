import { describe, expect, it } from "vitest";
import {
  BudgetsResponse,
  ModelMultiplier,
  ProviderBudget,
  ProviderBudgetStatus,
  UsageSettings,
} from "../src";

const claude = {
  id: "pb-claude",
  provider: "claude",
  unit: "usd",
  limit: 360,
  period: "weekly",
  warnAtPercent: 80,
  enabled: true,
} as const;

describe("provider budget contracts", () => {
  it("parses settings written before provider budgets existed", () => {
    const old = {
      prices: [],
      budgets: [{ id: "b1", projectId: null, period: "monthly", limitUsd: 50 }],
      rateLimitWarnPercent: 90,
      timezone: null,
    };
    const parsed = UsageSettings.parse(old);
    expect(parsed.providerBudgets).toEqual([]);
    expect(parsed.multipliers).toEqual([]);
    expect(parsed.budgets[0]).toMatchObject({ limitUsd: 50, warnAtPercent: 80 });
  });

  it("round-trips budgets in every unit and fills defaults", () => {
    const copilot = ProviderBudget.parse({
      id: "pb-copilot",
      provider: "copilot",
      unit: "tokens",
      limit: 150_000,
      period: "monthly",
    });
    expect(copilot).toMatchObject({ warnAtPercent: 80, enabled: true });
    const requests = { ...claude, id: "pb-req", unit: "requests", limit: 300 } as const;
    const credits = { ...claude, id: "pb-cr", provider: "copilot", unit: "credits" } as const;
    const settings = UsageSettings.parse({
      providerBudgets: [claude, copilot, requests, credits],
      multipliers: [
        { provider: "copilot", model: "gpt-5-mini", multiplier: 0, asOf: "2026-12-01" },
        {
          provider: "copilot",
          model: "claude-opus",
          multiplier: 0.33,
          asOf: "2026-12-01",
          sourceUrl: "https://example.com/multipliers",
        },
      ],
    });
    expect(UsageSettings.parse(JSON.parse(JSON.stringify(settings)))).toEqual(settings);
  });

  it("rejects a negative multiplier and an undated one", () => {
    const m = { provider: "copilot", model: "x", multiplier: 1, asOf: "2026-12-01" };
    expect(ModelMultiplier.safeParse({ ...m, multiplier: -1 }).success).toBe(false);
    expect(ModelMultiplier.safeParse({ ...m, asOf: undefined }).success).toBe(false);
  });

  it("rejects a zero limit, an unknown unit and an unknown period", () => {
    expect(ProviderBudget.safeParse({ ...claude, limit: 0 }).success).toBe(false);
    expect(ProviderBudget.safeParse({ ...claude, unit: "points" }).success).toBe(false);
    expect(ProviderBudget.safeParse({ ...claude, period: "daily" }).success).toBe(false);
  });

  it("round-trips statuses and reads older budget responses as having none", () => {
    const status = {
      budget: claude,
      providerName: "Claude",
      periodStart: "2026-11-30",
      periodEnd: "2026-12-06",
      used: 212.5,
      percent: 59,
      state: "ok",
      estimated: true,
      unmultipliedModels: [],
    } as const;
    expect(ProviderBudgetStatus.parse(status)).toEqual(status);
    const { unmultipliedModels: _, ...older } = status;
    expect(ProviderBudgetStatus.parse(older).unmultipliedModels).toEqual([]);
    const response = BudgetsResponse.parse({ budgets: [], providers: [status] });
    expect(BudgetsResponse.parse(JSON.parse(JSON.stringify(response)))).toEqual(response);
    expect(BudgetsResponse.parse({ budgets: [] }).providers).toEqual([]);
  });
});
