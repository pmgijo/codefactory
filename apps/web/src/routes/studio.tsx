import type { StudioDoc, StudioView } from "@codefactory/contracts";
import { Compass } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { EmptyState } from "@/components/common/bits";
import { ProjectFrame } from "@/components/project/project-frame";
import { BacklogPage } from "@/components/studio/backlog-page";
import { CurrentStatePage } from "@/components/studio/current-state-page";
import { useBreakdownToast } from "@/components/studio/review-toast";
import { SourcesPage } from "@/components/studio/sources-page";
import { type BacklogMode, StudioNav, type StudioPageKey } from "@/components/studio/studio-nav";
import { StudioSettings } from "@/components/studio/studio-settings";
import { SynthesizePage } from "@/components/studio/synthesize-page";
import { VisionPage } from "@/components/studio/vision-page";
import { Skeleton } from "@/components/ui/skeleton";
import { currentStateDone, useStudio, useStudioEnabled } from "@/lib/studio";
import { useViewport } from "@/lib/viewport";

/** Stories waiting for a decision, for the sidebar's count. */
function toDecide(doc: StudioDoc): number {
  let n = 0;
  for (const d of doc.domains)
    for (const c of d.capabilities)
      for (const e of c.epics) for (const s of e.stories) if (s.status === "proposed") n++;
  return n;
}

/**
 * Where a project's studio opens: the current state while existing code isn't mapped, the vision
 * until the vision file has goals, then the sources until a synthesis built a backlog, then the
 * backlog.
 */
export function landingPage(view: StudioView): StudioPageKey {
  if (view.doc.domains.length === 0 && !currentStateDone(view)) return "current";
  if (view.vision.goals.length === 0) return "vision";
  return view.doc.domains.length > 0 ? "backlog" : "sources";
}

function Body({
  projectId,
  page,
  view,
  mode,
}: {
  projectId: string;
  page: StudioPageKey;
  view: StudioView;
  mode: BacklogMode;
}) {
  if (page === "settings") return <StudioSettings projectId={projectId} view={view} />;
  if (page === "current") return <CurrentStatePage projectId={projectId} view={view} />;
  if (page === "vision") return <VisionPage projectId={projectId} view={view} />;
  if (page === "sources" || page === "evidence") {
    return <SourcesPage projectId={projectId} view={view} tab={page} />;
  }
  if (page === "synthesize" || page === "scans" || page === "review") {
    // One component for both, so a change's "See the whole debate" opens the right run.
    return <SynthesizePage projectId={projectId} view={view} review={page === "review"} />;
  }
  return <BacklogPage projectId={projectId} view={view} mode={mode} />;
}

/**
 * Product Studio for one project (off unless the server runs with
 * `CODEFACTORY_PRODUCT_STUDIO=1`): its own sidebar beside the page it shows.
 */
export function StudioPage({
  projectId,
  page,
  mode = "heatmap",
}: {
  projectId: string;
  page?: StudioPageKey;
  mode?: BacklogMode;
}) {
  const enabled = useStudioEnabled();
  // On wider screens the app's sidebar lists the studio's pages; phones keep the studio's own.
  const { drawerNav } = useViewport();
  const { data: view, isPending, error } = useStudio(projectId);
  useBreakdownToast(projectId, view);
  // The landing page is chosen once, when the record first loads, so saving the vision
  // doesn't move you off the page you're on.
  const [landing, setLanding] = useState<StudioPageKey | null>(null);
  useEffect(() => {
    if (view && !landing) setLanding(landingPage(view));
  }, [view, landing]);
  const open = page ?? landing ?? "vision";
  let body: ReactNode;
  if (!enabled) {
    body = (
      <EmptyState icon={<Compass />} title="Product Studio is switched off" className="flex-1">
        Start the server with CODEFACTORY_PRODUCT_STUDIO=1 to use it.
      </EmptyState>
    );
  } else if (isPending) {
    body = (
      <div className="space-y-2 p-6">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-24 w-full max-w-2xl" />
      </div>
    );
  } else if (error || !view) {
    body = (
      <EmptyState icon={<Compass />} title="Couldn't load Product Studio" className="flex-1">
        {error instanceof Error ? error.message : "Try again in a moment."}
      </EmptyState>
    );
  } else {
    body = <Body projectId={projectId} page={open} view={view} mode={mode} />;
  }
  const doc = view?.doc;
  return (
    <ProjectFrame projectId={projectId} section="studio">
      <div className="flex min-h-0 flex-1">
        {enabled && drawerNav && (
          <StudioNav
            projectId={projectId}
            page={open}
            counts={{
              current: !view
                ? null
                : !view.code.real
                  ? "not needed"
                  : view.doc.codebase?.status === "indexing"
                    ? "mapping"
                    : view.doc.codebase?.status === "done"
                      ? `${view.doc.codebase.units} units`
                      : null,
              goals: view?.vision.goals.length ?? 0,
              sources: doc?.sources.length ?? 0,
              toDecide: doc ? toDecide(doc) : 0,
              toReview: doc ? doc.changes.filter((c) => c.status === "pending").length : 0,
            }}
          />
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto scroll-thin">
          {body}
        </div>
      </div>
    </ProjectFrame>
  );
}
