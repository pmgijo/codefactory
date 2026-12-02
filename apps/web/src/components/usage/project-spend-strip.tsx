import { Link } from "@tanstack/react-router";
import { ArrowRight, Coins } from "lucide-react";
import { useProjectSpend } from "./api";
import { isApiEquivalent, money } from "./format";

/**
 * The project's spend in one line, above its sessions: today, the last 7 days and this month,
 * with what kind of figure it is and a link to the full report. Each session's own cost is on
 * its row.
 */
export function ProjectSpendStrip({ projectId }: { projectId: string }) {
  const { data } = useProjectSpend(projectId);
  if (!data) return null;
  const figures = [
    { label: "Today", value: data.todayUsd },
    { label: "7 days", value: data.last7Usd },
    { label: "This month", value: data.monthUsd },
  ];
  return (
    <div
      className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-border bg-card px-3 py-2 text-2xs"
      data-testid="project-spend-strip"
    >
      <span className="flex items-center gap-1.5 font-medium">
        <Coins className="size-3.5 text-muted-foreground" />
        {isApiEquivalent(data.billing) ? "API-equivalent spend" : "Spend"}
      </span>
      {figures.map((f) => (
        <span key={f.label} className="text-muted-foreground">
          {f.label}{" "}
          <span className="font-semibold text-foreground tabular-nums">
            {money(f.value, data.estimated)}
          </span>
        </span>
      ))}
      <Link
        to="/reports"
        search={{ project: projectId }}
        className="ml-auto inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
      >
        Full report <ArrowRight className="size-3" />
      </Link>
    </div>
  );
}
