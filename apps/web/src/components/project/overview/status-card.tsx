import type { Project, ProjectOverview, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Loader2 } from "lucide-react";
import { type NextStep, nextStep } from "@/components/studio/studio-steps";
import { Button } from "@/components/ui/button";
import { analysisLine } from "@/lib/overview";
import { BuiltRing, StepTrack } from "./progress";

/** The one thing to do next, as the page's main button. */
function NextButton({ projectId, next }: { projectId: string; next: NextStep }) {
  return (
    <Button size="sm" asChild data-testid="overview-next">
      {next.page === "factory" ? (
        <Link to="/projects/$projectId" params={{ projectId }} search={{ tab: "factory" }}>
          {next.label} <ArrowRight />
        </Link>
      ) : (
        <Link to="/projects/$projectId/studio" params={{ projectId }} search={{ page: next.page }}>
          {next.label} <ArrowRight />
        </Link>
      )}
    </Button>
  );
}

/** Where the product stands: how much is built, the four steps, and what to do next. */
export function StatusCard({
  project,
  overview,
  view,
}: {
  project: Project;
  overview: ProjectOverview;
  /** The studio's record, once read; the button waits for it. */
  view: StudioView | undefined;
}) {
  const a = overview.analysis;
  const known = a ? a.built + a.partial + a.missing > 0 : false;
  const next: NextStep | null = a
    ? view
      ? nextStep(view)
      : null
    : { page: "vision", label: "Start with the vision" };
  return (
    <section
      aria-label="Where it stands"
      className="space-y-2 rounded-lg border border-border bg-card px-3 py-2.5"
      data-testid="overview-status"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <BuiltRing project={project} overview={overview} />
        <div className="min-w-40 flex-1">
          <p className="flex items-center gap-1.5 text-[13px] font-medium">
            {a?.working && <Loader2 className="size-3.5 animate-spin text-status-running" />}
            {analysisLine(overview)}
          </p>
          <p className="text-2xs text-muted-foreground">
            {a && known
              ? `${a.built} built · ${a.partial} partly built · ${a.missing} missing`
              : "Say what you want to achieve; Product Studio reads the code and shows what is built and what is missing."}
          </p>
        </div>
        {next && <NextButton projectId={project.id} next={next} />}
      </div>
      {a && <StepTrack projectId={project.id} steps={a.steps} working={a.working} />}
    </section>
  );
}
