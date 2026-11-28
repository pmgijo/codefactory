import { useUsageReport } from "./api";
import { isApiEquivalent, localToday, money } from "./format";
import { monthRange } from "./weeks";

/**
 * Today's spend across every project, for the Usage row in the sidebar (§12.6): the same month
 * report the spend chip reads, so it adds no request. Nothing until there is some.
 */
export function TodaySpend() {
  const today = localToday();
  const { from, to } = monthRange(today);
  const { data } = useUsageReport({ from, to });
  if (!data) return null;
  const at = data.days.indexOf(today);
  const rows = data.series.provider ?? [];
  const usd = at < 0 ? 0 : rows.reduce((sum, s) => sum + (s.dailyCostUsd[at] ?? 0), 0);
  if (usd <= 0) return null;
  const estimated = data.totals.estimatedCostUsd > 0;
  return (
    <span
      className="text-3xs text-muted-foreground tabular-nums"
      title={`${isApiEquivalent(data.billing) ? "API-equivalent spend" : "Spend"} today`}
      data-testid="sidebar-today-spend"
    >
      {money(usd, estimated)} today
    </span>
  );
}
