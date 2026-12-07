import type { BriefView, RequirementProgressState } from "@codefactory/contracts";
import { BarChart3, ExternalLink } from "lucide-react";
import { EmptyState } from "@/components/common/bits";
import { cn } from "@/lib/utils";

const STATE: Record<RequirementProgressState, { label: string; className: string }> = {
  done: { label: "Done", className: "text-status-done" },
  in_progress: { label: "In progress", className: "text-status-running" },
  not_started: { label: "Not started", className: "text-muted-foreground" },
  not_planned: { label: "No issue yet", className: "text-status-waiting" },
  descoped: { label: "Out of scope", className: "text-muted-foreground line-through" },
};

/** What has been done, per requirement, from its issues and their pull requests. */
export function ProgressView({ view }: { view: BriefView }) {
  const rows = view.progress;
  if (rows.length === 0) {
    return (
      <EmptyState icon={<BarChart3 />} title="Nothing to report yet">
        Once requirements are accepted and raised as issues, this shows each one's state from GitHub
        and Jira.
      </EmptyState>
    );
  }
  const live = rows.filter((r) => r.state !== "descoped");
  const done = live.filter((r) => r.state === "done").length;
  const counts = (Object.keys(STATE) as RequirementProgressState[]).map((s) => ({
    state: s,
    n: rows.filter((r) => r.state === s).length,
  }));
  return (
    <div className="space-y-4" data-testid="progress-view">
      <div className="space-y-2">
        <p className="text-[13px]">
          <span className="text-lg font-semibold tabular-nums">{done}</span>
          <span className="text-muted-foreground"> of {live.length} requirements done</span>
        </p>
        <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div
            className="bg-status-done"
            style={{ width: `${(done / Math.max(1, live.length)) * 100}%` }}
          />
          <div
            className="bg-status-running"
            style={{
              width: `${(live.filter((r) => r.state === "in_progress").length / Math.max(1, live.length)) * 100}%`,
            }}
          />
        </div>
        <p className="flex flex-wrap gap-3 text-2xs text-muted-foreground">
          {counts
            .filter((c) => c.n > 0)
            .map((c) => (
              <span key={c.state}>
                {STATE[c.state].label}: {c.n}
              </span>
            ))}
        </p>
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {rows.map((r) => (
          <li
            key={r.requirementId}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
          >
            <span className="font-mono text-2xs text-muted-foreground">{r.requirementId}</span>
            <span className="min-w-0 flex-1 text-[13px]">{r.title}</span>
            <span className="flex flex-wrap gap-2">
              {r.issues.map((i) => (
                <a
                  key={i.key}
                  href={i.url}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(
                    "inline-flex items-center gap-1 text-2xs hover:underline",
                    i.state === "closed" ? "text-status-done" : "text-primary",
                  )}
                >
                  {i.key}
                  {i.prs.length > 0 && ` · ${i.prs.length} PR`}
                  <ExternalLink className="size-3" />
                </a>
              ))}
            </span>
            <span className={cn("w-24 text-right text-2xs font-medium", STATE[r.state].className)}>
              {STATE[r.state].label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
