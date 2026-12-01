import type {
  BudgetUnit,
  ModelMultiplier,
  ProviderBudget,
  ProviderBudgetPeriod,
  ProviderBudgetStatus,
} from "@codefactory/contracts";
import { addDays, type PricedRow } from "./aggregate";
import type { AlertSpec } from "./alerts";
import { findMultiplier, type RequestRow } from "./requests";

/**
 * Per-provider budgets (§12.6): the current period of each, what was used in it in the
 * budget's unit, and the alerts to raise. Pure; the usage service feeds it ledger rows.
 */

/**
 * First and last local day (inclusive) of the period `today` falls in. Calendar arithmetic on
 * the local day only, so it holds at any hour: weeks run Monday to Sunday, months are calendar
 * months.
 */
export function providerPeriod(
  period: ProviderBudgetPeriod,
  today: string,
): { start: string; end: string } {
  if (period === "weekly") {
    // 0 = Sunday ... 6 = Saturday for the calendar day itself (UTC midnight, no zone shift).
    const weekday = new Date(`${today}T00:00:00.000Z`).getUTCDay();
    const start = addDays(today, -((weekday + 6) % 7));
    return { start, end: addDays(start, 6) };
  }
  const start = `${today.slice(0, 7)}-01`;
  const nextMonth = new Date(`${start}T00:00:00.000Z`);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  return { start, end: addDays(nextMonth.toISOString().slice(0, 10), -1) };
}

/** What a provider budget is measured from. */
export interface BudgetInputs {
  /** Priced ledger rows (for `usd` and `tokens`). */
  rows: PricedRow[];
  /** Turns started (for `requests` and `credits`). */
  requests: RequestRow[];
  multipliers: ModelMultiplier[];
}

/**
 * Use of one provider between two local days in a unit (see `BudgetUnit`): `usd` and `tokens`
 * from the ledger, `requests` and `credits` from the turns started, credits weighted by the
 * model's multiplier (1 when it has none, listed in `unmultiplied`).
 */
export function measure(
  provider: string,
  unit: BudgetUnit,
  start: string,
  end: string,
  inputs: BudgetInputs,
): { used: number; estimated: boolean; unmultiplied: string[] } {
  const within = (r: { provider: string; day: string }) =>
    r.provider === provider && r.day >= start && r.day <= end;
  if (unit === "usd" || unit === "tokens") {
    const rows = inputs.rows.filter(within);
    const used = rows.reduce(
      (sum, r) => sum + (unit === "usd" ? r.costUsd : r.inputTokens + r.outputTokens),
      0,
    );
    const estimated = unit === "usd" && rows.some((r) => r.costSource !== "reported");
    return { used, estimated, unmultiplied: [] };
  }
  const requests = inputs.requests.filter(within);
  if (unit === "requests") return { used: requests.length, estimated: false, unmultiplied: [] };
  const missing = new Set<string>();
  let used = 0;
  for (const r of requests) {
    const m = findMultiplier(provider, r.model, inputs.multipliers);
    if (!m) missing.add(r.model);
    used += m ? m.multiplier : 1;
  }
  return { used, estimated: false, unmultiplied: [...missing].sort() };
}

/** Where a provider budget stands in the period `today` falls in. */
export function providerBudgetStatus(
  budget: ProviderBudget,
  inputs: BudgetInputs,
  today: string,
  providerName: string,
): ProviderBudgetStatus {
  const { start, end } = providerPeriod(budget.period, today);
  const { used, estimated, unmultiplied } = measure(
    budget.provider,
    budget.unit,
    start,
    end,
    inputs,
  );
  const percent = (used / budget.limit) * 100;
  const state = percent >= 100 ? "exceeded" : percent >= budget.warnAtPercent ? "warning" : "ok";
  return {
    budget,
    providerName,
    periodStart: start,
    periodEnd: end,
    used: Math.round(used * 1e6) / 1e6,
    percent: Math.round(percent * 10) / 10,
    state,
    estimated,
    unmultipliedModels: unmultiplied,
  };
}

/** "$212.40", "48,200 tokens", "310 requests". */
export function formatAmount(n: number, unit: BudgetUnit): string {
  if (unit === "usd") return `$${n.toFixed(2)}`;
  const count = n.toLocaleString("en-US", { maximumFractionDigits: unit === "credits" ? 2 : 0 });
  return `${count} ${unit}`;
}

/**
 * Alerts for provider budgets past their warning share or limit. Ids carry the budget, the
 * period's first day and the level, so each is raised once per period.
 */
export function providerBudgetAlerts(statuses: ProviderBudgetStatus[]): AlertSpec[] {
  const out: AlertSpec[] = [];
  for (const s of statuses) {
    if (!s.budget.enabled || s.state === "ok") continue;
    const { budget } = s;
    const period = budget.period === "weekly" ? "Weekly" : "Monthly";
    const figures = `${formatAmount(s.used, budget.unit)} of ${formatAmount(budget.limit, budget.unit)}`;
    const exceeded = s.state === "exceeded";
    const dollars =
      budget.unit === "usd" ? " Dollar figures are API-equivalent, not your bill." : "";
    out.push({
      id: `inbox:usage:provider-budget:${budget.id}:${s.periodStart}:${s.state}`,
      title: exceeded
        ? `${period} ${s.providerName} budget exceeded: ${figures}`
        : `${period} ${s.providerName} budget at ${Math.floor(s.percent)}%: ${figures}`,
      body: exceeded
        ? `Use of ${s.providerName} passed its budget for ${s.periodStart} to ${s.periodEnd}.${dollars}`
        : `Use of ${s.providerName} reached the ${budget.warnAtPercent}% warning level for ${s.periodStart} to ${s.periodEnd}.${dollars}`,
      priority: exceeded ? "high" : "normal",
      projectId: null,
    });
  }
  return out;
}
