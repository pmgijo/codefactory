import type { ProviderBudgetStatus } from "@codefactory/contracts";
import { cn } from "@/lib/utils";
import {
  CREDITS_RULE,
  compactAmount,
  exactAmount,
  PERIOD_SHORT,
  periodDates,
  STATE_BAR,
  STATE_TEXT,
} from "./budget-format";

/** A slim bar for a provider budget: green, amber at the warn share, red when over. */
export function BudgetBar({
  status,
  className,
}: {
  status: ProviderBudgetStatus;
  className?: string;
}) {
  return (
    <span
      className={cn("block h-1 overflow-hidden rounded-full bg-muted", className)}
      data-testid="budget-bar"
      data-state={status.state}
    >
      <span
        className={cn("block h-full rounded-full", STATE_BAR[status.state])}
        style={{ width: `${Math.min(100, Math.max(status.percent, status.used > 0 ? 3 : 0))}%` }}
      />
    </span>
  );
}

/** "Claude $212 / $360 wk", "Copilot 48k / 150k credits mo". */
export function meterText(s: ProviderBudgetStatus): string {
  const { unit, limit, period } = s.budget;
  const word = unit === "usd" ? "" : ` ${unit}`;
  return `${s.providerName} ${compactAmount(s.used, unit)} / ${compactAmount(limit, unit)}${word} ${PERIOD_SHORT[period]}`;
}

/** One line per budget for screen readers: "Claude: 59% of the weekly budget, on track". */
export function meterLabel(statuses: ProviderBudgetStatus[]): string {
  const parts = statuses.map(
    (s) =>
      `${s.providerName}: ${Math.round(s.percent)}% of the ${s.budget.period === "weekly" ? "weekly" : "monthly"} budget, ${STATE_TEXT[s.state].toLowerCase()}`,
  );
  return `Usage. ${parts.join(". ")}`;
}

/**
 * The top bar's budget meters, fullest first: name, figures and bar per provider on wide
 * screens, the fullest one's figures and the other bars on medium ones, the bars alone on
 * narrower ones. Details live in the tooltip (`BudgetMeterDetails`).
 */
export function TopBarBudgetMeters({ statuses }: { statuses: ProviderBudgetStatus[] }) {
  return (
    <span className="hidden items-center gap-3 sm:flex" data-testid="top-bar-budgets">
      {statuses.map((s, i) => (
        <span
          key={s.budget.id}
          className="flex flex-col gap-0.5"
          data-testid="top-bar-budget"
          data-state={s.state}
        >
          <span
            className={cn(
              "hidden text-3xs whitespace-nowrap tabular-nums",
              // The fullest budget gets its figures first; the others from wider screens on.
              i === 0 ? "lg:inline" : "xl:inline",
              s.state === "ok" ? "text-muted-foreground" : "font-medium text-foreground",
            )}
          >
            {meterText(s)}
          </span>
          <BudgetBar status={s} className={i === 0 ? "w-10 lg:w-full" : "w-10 xl:w-full"} />
        </span>
      ))}
    </span>
  );
}

/** The tooltip body: period dates, exact figures and unit per budget, and what dollars are. */
export function BudgetMeterDetails({ statuses }: { statuses: ProviderBudgetStatus[] }) {
  const dollars = statuses.some((s) => s.budget.unit === "usd");
  return (
    <div className="space-y-2 py-0.5" data-testid="budget-details">
      {statuses.map((s) => (
        <div key={s.budget.id} className="space-y-0.5">
          <div className="font-medium">
            {s.providerName} · {STATE_TEXT[s.state]} ({Math.round(s.percent)}%)
          </div>
          <div className="tabular-nums">
            {exactAmount(s.used, s.budget.unit)} of {exactAmount(s.budget.limit, s.budget.unit)}
            {s.budget.unit === "usd" ? " API-equivalent" : ""}
            {s.estimated ? " (partly estimated)" : ""}
          </div>
          <div className="opacity-70">{periodDates(s.periodStart, s.periodEnd)}</div>
          {s.budget.unit === "credits" && <div className="opacity-70">{CREDITS_RULE}</div>}
          {s.unmultipliedModels.length > 0 && (
            <div data-testid="budget-missing-multipliers">
              No multiplier yet, counted as 1: {s.unmultipliedModels.join(", ")}
            </div>
          )}
        </div>
      ))}
      {dollars && (
        <p className="opacity-70">
          Dollars are API-equivalent: what the work would cost on API credits, not your bill.
        </p>
      )}
    </div>
  );
}
