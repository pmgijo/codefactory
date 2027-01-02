import type { OverviewStep, Project, ProjectOverview } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ProjectTile } from "@/components/shell/sidebar/project-group";
import { builtPercent, STEP_LABEL, STEP_PAGE } from "@/lib/overview";
import { cn } from "@/lib/utils";

/** The pictures of a project's progress, shared by Home and the project's own Overview. */

const SIZE = 40;
const WIDTH = 4;
const RADIUS = (SIZE - WIDTH) / 2;
const ROUND = 2 * Math.PI * RADIUS;

/** Built and partly built as arcs around the percentage; an empty ring before anything is known. */
export function BuiltRing({ project, overview }: { project: Project; overview: ProjectOverview }) {
  const a = overview.analysis;
  const pct = builtPercent(overview);
  const all = a ? a.built + a.partial + a.missing : 0;
  const arc = (n: number, before: number, className: string) =>
    n > 0 && (
      <circle
        cx={SIZE / 2}
        cy={SIZE / 2}
        r={RADIUS}
        fill="none"
        strokeWidth={WIDTH}
        className={className}
        strokeDasharray={`${(n / all) * ROUND} ${ROUND}`}
        strokeDashoffset={-(before / all) * ROUND}
      />
    );
  return (
    <span
      className="relative flex size-10 shrink-0 items-center justify-center"
      title={a && pct !== null ? `${a.built} built, ${a.partial} partly, ${a.missing} missing` : ""}
    >
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="absolute inset-0 -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          fill="none"
          strokeWidth={WIDTH}
          className="stroke-muted"
        />
        {a && all > 0 && arc(a.built, 0, "stroke-status-done")}
        {a && all > 0 && arc(a.partial, a.built, "stroke-primary")}
      </svg>
      {pct === null ? (
        <ProjectTile project={project} className="size-5 text-2xs" />
      ) : (
        <span className="text-2xs font-semibold tabular-nums">
          {pct}
          <span className="text-[8px] text-muted-foreground">%</span>
        </span>
      )}
    </span>
  );
}

/** The four steps as segments, each a link to its page. */
export function StepTrack({
  projectId,
  steps,
  working,
}: {
  projectId: string;
  steps: OverviewStep[];
  working: boolean;
}) {
  return (
    <ol className="grid grid-cols-4 gap-1" aria-label="Product analysis">
      {steps.map((s) => (
        <li key={s.key} className="min-w-0">
          <Link
            to="/projects/$projectId/studio"
            params={{ projectId }}
            search={{ page: STEP_PAGE[s.key] }}
            className="group/step block pt-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-state={s.state}
          >
            <span
              className={cn(
                "block h-1 rounded-full transition-[filter] group-hover/step:brightness-125",
                s.state === "done" && "bg-status-done",
                s.state === "now" &&
                  (working ? "animate-pulse bg-status-running" : "bg-primary/55"),
                s.state === "todo" && "bg-muted",
              )}
            />
            <span
              className={cn(
                "mt-0.5 block truncate text-3xs group-hover/step:text-foreground",
                s.state === "now" ? "font-medium text-foreground" : "text-muted-foreground",
              )}
            >
              {STEP_LABEL[s.key]}
              <span className="sr-only">
                {s.state === "done" ? ", done" : s.state === "now" ? ", next" : ", to do"}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}
