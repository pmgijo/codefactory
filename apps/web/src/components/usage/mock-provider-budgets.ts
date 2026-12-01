import type { ModelMultiplier, ProviderBudget, ProviderBudgetStatus } from "@codefactory/contracts";
import { localToday, shiftDay } from "./format";

/** Sample provider budgets for the mock client: Claude weekly in dollars, Copilot in credits. */
export const MOCK_PROVIDER_BUDGETS: ProviderBudget[] = [
  {
    id: "pb-claude",
    provider: "claude",
    unit: "usd",
    limit: 360,
    period: "weekly",
    warnAtPercent: 80,
    enabled: true,
  },
  {
    id: "pb-copilot",
    provider: "copilot",
    unit: "credits",
    limit: 150_000,
    period: "monthly",
    warnAtPercent: 80,
    enabled: true,
  },
];

/** A sample multiplier for the mock (not a published figure). */
export const MOCK_MULTIPLIERS: ModelMultiplier[] = [
  { provider: "copilot", model: "claude-sonnet-5-5", multiplier: 1, asOf: "2026-12-01" },
];

const NAMES: Record<string, string> = { claude: "Claude", copilot: "GitHub Copilot" };
/** How far into each sample budget the mock is: about 60% for Claude, 90% for Copilot. */
const SHARE: Record<string, number> = { claude: 0.59, copilot: 0.9 };

function period(b: ProviderBudget, today: string): { start: string; end: string } {
  if (b.period === "weekly") {
    const weekday = new Date(`${today}T00:00:00.000Z`).getUTCDay();
    const start = shiftDay(today, -((weekday + 6) % 7));
    return { start, end: shiftDay(start, 6) };
  }
  const start = `${today.slice(0, 7)}-01`;
  const next = new Date(`${start}T00:00:00.000Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { start, end: shiftDay(next.toISOString().slice(0, 10), -1) };
}

/** Statuses for the mock's provider budgets at fixed shares of their limits. */
export function mockProviderStatuses(budgets: ProviderBudget[]): ProviderBudgetStatus[] {
  const today = localToday();
  return budgets.map((b) => {
    const used = Math.round(b.limit * (SHARE[b.provider] ?? 0.35) * 100) / 100;
    const percent = Math.round((used / b.limit) * 1000) / 10;
    const { start, end } = period(b, today);
    return {
      budget: b,
      providerName: NAMES[b.provider] ?? b.provider,
      periodStart: start,
      periodEnd: end,
      used,
      percent,
      state: percent >= 100 ? "exceeded" : percent >= b.warnAtPercent ? "warning" : "ok",
      estimated: b.unit === "usd",
      // A sample model the mock's multiplier table doesn't cover yet.
      unmultipliedModels: b.unit === "credits" ? ["gpt-5.3-codex"] : [],
    };
  });
}
