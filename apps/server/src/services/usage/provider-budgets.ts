import type {
  BudgetUnit,
  ProviderBudget,
  ProviderBudgetPeriod,
  ProviderBudgetStatus,
} from "@codefactory/contracts";
import { addDays, type PricedRow } from "./aggregate";
import type { AlertSpec } from "./alerts";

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

/** How much one ledger row counts in a unit (see `BudgetUnit` for what each counts). */
export function measure(row: PricedRow, unit: BudgetUnit): number {
  switch (unit) {
    case "usd":
      return row.costUsd;
    case "tokens":
      return row.inputTokens + row.outputTokens;
    case "requests":
      return 1;
  }
}

/** Where a provider budget stands, from all priced rows that may fall in its period. */
export function providerBudgetStatus(
  budget: ProviderBudget,
  rows: PricedRow[],
  today: string,
  providerName: string,
): ProviderBudgetStatus {
  const { start, end } = providerPeriod(budget.period, today);
  const inPeriod = rows.filter(
    (r) => r.provider === budget.provider && r.day >= start && r.day <= end,
  );
  const used = inPeriod.reduce((sum, r) => sum + measure(r, budget.unit), 0);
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
    estimated: budget.unit === "usd" && inPeriod.some((r) => r.costSource !== "reported"),
  };
}

/** "$212.40", "48,200 tokens", "310 requests". */
export function formatAmount(n: number, unit: BudgetUnit): string {
  if (unit === "usd") return `$${n.toFixed(2)}`;
  const count = Math.round(n).toLocaleString("en-US");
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
