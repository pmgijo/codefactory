import {
  type GithubCheck,
  isSonarCheck,
  type SonarProjectReport,
  sonarProblems,
} from "@codefactory/contracts";
import { ChevronDown, ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { platform } from "@/lib/platform";
import { useProject } from "@/lib/queries";
import { useSonarRefresh, useSonarReport } from "@/lib/sonar";
import { cn } from "@/lib/utils";

const FAILED = (c: GithubCheck) =>
  c.conclusion !== null && !["success", "neutral", "skipped"].includes(c.conclusion);

/** Whether `check` is the project's failed Sonar check, so its details can be shown. */
export function useIsFailedSonarCheck(projectId: string, check: GithubCheck): boolean {
  const link = useProject(projectId)?.sonar;
  return Boolean(link && FAILED(check) && isSonarCheck(link, check.name));
}

const where = (x: { file: string | null; line: number | null }) =>
  x.file ? `${x.file}${x.line ? `:${x.line}` : ""}` : "the project";

function SonarProject({ p }: { p: SonarProjectReport }) {
  return (
    <div className="space-y-1.5" data-testid="sonar-project">
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "rounded px-1.5 py-px text-3xs font-semibold",
            p.gate === "ERROR"
              ? "bg-status-failed/15 text-status-failed"
              : "bg-muted text-muted-foreground",
          )}
        >
          {p.gate === "ERROR" ? "Gate failed" : (p.gate ?? "Unknown")}
        </span>
        <span className="min-w-0 truncate font-mono text-[12px]">{p.key}</span>
        {p.path && <span className="truncate text-3xs text-muted-foreground">{p.path}/</span>}
        <button
          type="button"
          onClick={() => platform.openExternal(p.url)}
          className="ml-auto inline-flex shrink-0 items-center gap-1 text-3xs text-primary hover:underline"
        >
          Open in Sonar <ExternalLink className="size-3" />
        </button>
      </div>
      {p.error && <p className="text-3xs text-status-failed">{p.error}</p>}
      {p.conditions.length > 0 && (
        <ul className="space-y-0.5">
          {p.conditions.map((c) => (
            <li key={c.metric} className="text-2xs">
              <span className="font-mono">{c.metric}</span>{" "}
              <span className="text-muted-foreground">
                is {c.actual ?? "?"}
                {c.threshold !== null &&
                  `, needs ${c.comparator === "LT" ? "≥" : "≤"} ${c.threshold}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(p.issues.length > 0 || p.hotspots.length > 0) && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {p.issues.map((i) => (
            <li key={i.key} className="space-y-0.5 px-2 py-1.5">
              <div className="text-[12px] leading-snug">{i.message}</div>
              <div className="flex flex-wrap gap-x-2 text-3xs text-muted-foreground">
                <span className="font-mono">{where(i)}</span>
                <span>{i.rule}</span>
                {i.severity && <span>{i.severity.toLowerCase()}</span>}
              </div>
            </li>
          ))}
          {p.hotspots.map((h) => (
            <li key={h.key} className="space-y-0.5 px-2 py-1.5">
              <div className="text-[12px] leading-snug">
                <span className="mr-1 rounded bg-status-waiting/15 px-1 text-3xs text-status-waiting">
                  Hotspot
                </span>
                {h.message}
              </div>
              <div className="flex flex-wrap gap-x-2 text-3xs text-muted-foreground">
                <span className="font-mono">{where(h)}</span>
                {h.rule && <span>{h.rule}</span>}
                {h.probability && <span>{h.probability.toLowerCase()} risk</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {(p.issuesTotal > p.issues.length || p.hotspotsTotal > p.hotspots.length) && (
        <p className="text-3xs text-muted-foreground">
          Showing {p.issues.length + p.hotspots.length} of {p.issuesTotal + p.hotspotsTotal}; the
          rest are in Sonar.
        </p>
      )}
    </div>
  );
}

/**
 * What Sonar says about a pull request whose Sonar check failed (`docs/sonar.md`), folded under the
 * check in the PR panel: each failing Sonar project's gate conditions, issues and hotspots, read
 * from the Sonar server when opened.
 */
export function SonarCheckDetails({ projectId, number }: { projectId: string; number: number }) {
  const [open, setOpen] = useState(true);
  const report = useSonarReport(projectId, number, open);
  const refresh = useSonarRefresh(projectId, number);
  const problems = report.data ? sonarProblems(report.data) : [];
  return (
    <div className="space-y-2 bg-muted/30 px-3 py-2" data-testid="sonar-details">
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="xs"
          className="-ml-2"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <ChevronDown className={cn("transition-transform", !open && "-rotate-90")} />
          What Sonar found
        </Button>
        {open && report.data && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="ml-auto"
            aria-label="Read Sonar again"
            disabled={refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            <RefreshCw className={cn(refresh.isPending && "motion-safe:animate-spin")} />
          </Button>
        )}
      </div>
      {open &&
        (report.isLoading ? (
          <p className="text-2xs text-muted-foreground">Reading Sonar…</p>
        ) : report.error ? (
          <p className="text-2xs text-status-failed">{report.error.message}</p>
        ) : problems.length === 0 ? (
          <p className="text-2xs text-muted-foreground">
            Sonar reports no failing gate or open issue for this pull request. The check may be out
            of date, or failed for another reason: open it for its log.
          </p>
        ) : (
          <div className="space-y-3">
            {problems.map((p) => (
              <SonarProject key={p.key} p={p} />
            ))}
          </div>
        ))}
    </div>
  );
}
