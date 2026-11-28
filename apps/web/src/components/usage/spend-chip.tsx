import { Coins } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useProjectSpend, useUsageReport } from "./api";
import { isApiEquivalent, localToday, money, shortDay } from "./format";
import { monthRange, weeklySpend } from "./weeks";

const monthName = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });

/**
 * Spend for the calendar month (the 1st to the last day) and for the current week, in the top
 * right of the page headers. The popover lists every week of the month. Opens nothing until the
 * report has loaded, and stays out of the way on narrow screens.
 */
export function SpendChip({ className }: { className?: string }) {
  const today = localToday();
  const { from, to } = monthRange(today);
  const { data } = useUsageReport({ from, to });
  if (!data) return null;
  const weeks = weeklySpend(data.days, data.series.provider?.length ? sumDaily(data) : [], today);
  const week = weeks.find((w) => w.current);
  const label = isApiEquivalent(data.billing) ? "API-equivalent spend" : "Spend";
  const estimated = data.totals.estimatedCostUsd > 0;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="spend-chip"
          aria-label={`${label} this month`}
          className={cn(
            "hidden h-6 shrink-0 items-center gap-1.5 rounded-md border border-border/80 px-2 text-2xs whitespace-nowrap text-muted-foreground tabular-nums transition-colors hover:text-foreground sm:inline-flex",
            className,
          )}
        >
          <Coins className="size-3" />
          <span className="text-foreground/90">{money(data.totals.costUsd, estimated)}</span>
          <span>{monthName(from)}</span>
          <span className="text-muted-foreground/60">·</span>
          <span className="text-foreground/90">{money(week?.costUsd ?? 0, estimated)}</span>
          <span>week</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3">
        <div className="mb-2 flex items-baseline justify-between">
          <span className="text-xs font-medium">{label}</span>
          <span className="text-2xs text-muted-foreground">
            {shortDay(from)} – {shortDay(to)}
          </span>
        </div>
        <ul className="space-y-1 text-xs tabular-nums">
          {weeks.map((w) => (
            <li
              key={w.from}
              className={cn(
                "flex items-center justify-between rounded px-1.5 py-0.5",
                w.current && "bg-accent",
              )}
            >
              <span className="text-muted-foreground">
                {w.from === w.to ? shortDay(w.from) : `${shortDay(w.from)} – ${shortDay(w.to)}`}
              </span>
              <span>{money(w.costUsd, estimated)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex items-center justify-between border-t border-border pt-2 text-xs font-medium tabular-nums">
          <span>Month</span>
          <span>{money(data.totals.costUsd, estimated)}</span>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The report's cost for every day, across all providers, aligned with `data.days`. */
function sumDaily(data: {
  days: string[];
  series: Record<string, { dailyCostUsd: number[] }[] | undefined>;
}): number[] {
  const rows = data.series.provider ?? [];
  return data.days.map((_, i) => rows.reduce((sum, s) => sum + (s.dailyCostUsd[i] ?? 0), 0));
}

/** A project's spend this month, for its row in the sidebar. Nothing until there is some. */
export function ProjectMonthSpend({
  projectId,
  className,
}: {
  projectId: string;
  className?: string;
}) {
  const { data } = useProjectSpend(projectId);
  if (!data || data.monthUsd <= 0) return null;
  return (
    <span
      className={cn("text-3xs text-muted-foreground tabular-nums", className)}
      title={`${isApiEquivalent(data.billing) ? "API-equivalent spend" : "Spend"} this month`}
      data-testid="project-month-spend"
    >
      {money(data.monthUsd, data.estimated)}
    </span>
  );
}
