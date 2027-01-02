import type { FactoryStatus, GithubPr, Session } from "@codefactory/contracts";
import { Link, type LinkProps } from "@tanstack/react-router";
import { shortDuration } from "@/components/factory-view/view-stats";
import { statusTone } from "@/lib/format";
import { summaryState } from "@/lib/github-checks";
import { cn } from "@/lib/utils";

export interface Stat {
  key: string;
  value: string;
  label: string;
  /** What it links to. */
  page: "sessions" | "github" | "factory" | "automations";
  tone?: "running" | "failed";
}

/** The project's figures worth a look, in reading order; one that is zero or unknown is left out.
 * The factory's own counts are the chevrons above it (`WorkFlow`). */
export function projectStats(d: {
  sessions: Session[];
  open: GithubPr[];
  merged: number;
  factory: FactoryStatus | undefined;
  automations: number;
}): Stat[] {
  const stats: Stat[] = [];
  const add = (n: number, stat: Omit<Stat, "value">) => {
    if (n > 0) stats.push({ ...stat, value: String(n) });
  };
  const s = (n: number) => (n === 1 ? "" : "s");
  const working = d.sessions.filter((x) => statusTone[x.status] === "running").length;
  add(working, {
    key: "working",
    label: `session${s(working)} working`,
    page: "sessions",
    tone: "running",
  });
  add(d.open.length, {
    key: "open",
    label: `open pull request${s(d.open.length)}`,
    page: "github",
  });
  const failing = d.open.filter((p) => summaryState(p.checks) === "failed").length;
  add(failing, { key: "failing", label: "failing checks", page: "github", tone: "failed" });
  add(d.merged, { key: "merged", label: "merged in 30 days", page: "github" });
  const median = d.factory?.stats.medianMergeMs7d ?? null;
  if (median !== null)
    stats.push({
      key: "median",
      value: shortDuration(median),
      label: "from issue to merge",
      page: "factory",
    });
  add(d.automations, {
    key: "automations",
    label: `automation${s(d.automations)} on`,
    page: "automations",
  });
  return stats;
}

function linkTo(projectId: string, page: Stat["page"]): LinkProps {
  const params = { projectId };
  return page === "automations"
    ? { to: "/projects/$projectId/automations", params }
    : { to: "/projects/$projectId", params, search: { tab: page } };
}

/** The figures as one slim line, each a link to the page behind it. */
export function StatsRow({ projectId, stats }: { projectId: string; stats: Stat[] }) {
  if (stats.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 px-3 text-2xs" data-testid="overview-stats">
      {stats.map((s) => (
        <li key={s.key}>
          <Link
            {...linkTo(projectId, s.page)}
            className="inline-flex items-baseline gap-1 rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10 pointer-coarse:items-center"
          >
            <span
              className={cn(
                "text-[13px] font-semibold text-foreground tabular-nums",
                s.tone === "running" && "text-status-running",
                s.tone === "failed" && "text-status-failed",
              )}
            >
              {s.value}
            </span>
            {s.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}
