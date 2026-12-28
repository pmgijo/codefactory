import type { Project, ProjectOverview } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { GitMerge, GitPullRequest } from "lucide-react";
import { SectionLabel } from "@/components/common/bits";
import { BuiltRing, StepTrack } from "@/components/project/overview/progress";
import { analysisLine, useOverview } from "@/lib/overview";
import { useSnapshotData } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * The top of Home: every project's status as a picture. A ring shows how much of the product is
 * built, four segments how far its product analysis has got, and the pull request counts what is
 * being built now. A project never analysed shows its pull requests only, never a made-up figure.
 */

function OverviewRow({ project, overview }: { project: Project; overview: ProjectOverview }) {
  const a = overview.analysis;
  const { open, merged } = overview.prs;
  const waits = Boolean(a && !a.working && a.decisions > 0);
  return (
    <li className="flex items-center gap-3 px-3 py-2" data-testid="home-overview-row">
      <BuiltRing project={project} overview={overview} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <Link
            to="/projects/$projectId"
            params={{ projectId: project.id }}
            className="min-w-0 truncate text-[13px] font-medium hover:underline"
          >
            {project.name}
          </Link>
          <span
            className={cn(
              "shrink-0 text-2xs text-muted-foreground",
              a?.working && "text-status-running",
              waits && "text-status-waiting",
            )}
          >
            {analysisLine(overview)}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-2 text-2xs text-muted-foreground tabular-nums">
            <span className="flex items-center gap-0.5" title={`${open} open pull requests`}>
              <GitPullRequest className="size-3 text-status-running" /> {open}
            </span>
            <span
              className="flex items-center gap-0.5"
              title={`${merged} pull requests merged in the last 30 days`}
            >
              <GitMerge className="size-3 text-status-done" /> {merged}
            </span>
          </span>
        </div>
        {a && <StepTrack projectId={project.id} steps={a.steps} working={a.working} />}
      </div>
    </li>
  );
}

export function ProjectOverviews() {
  const projects = useSnapshotData((s) => s.projects, []);
  const { data } = useOverview();
  if (!data) return null;
  const of = new Map(data.projects.map((p) => [p.projectId, p]));
  // Analysed projects first: they have the most to show.
  const rows = projects
    .flatMap((project) => {
      const overview = of.get(project.id);
      return overview ? [{ project, overview }] : [];
    })
    .sort((x, y) => Number(Boolean(y.overview.analysis)) - Number(Boolean(x.overview.analysis)));
  if (rows.length === 0) return null;
  return (
    <section aria-label="Progress" data-testid="home-overview">
      <div className="mb-1.5 flex items-center gap-3">
        <SectionLabel>Progress</SectionLabel>
        <span className="ml-auto flex items-center gap-2.5 text-3xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-status-done" /> Built
          </span>
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-primary" /> Partly
          </span>
        </span>
      </div>
      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {rows.map((r) => (
          <OverviewRow key={r.project.id} {...r} />
        ))}
      </ul>
    </section>
  );
}
