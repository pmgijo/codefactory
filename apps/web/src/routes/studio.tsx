import type { StudioView } from "@codefactory/contracts";
import { Compass } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { EmptyState } from "@/components/common/bits";
import { ProjectFrame } from "@/components/project/project-frame";
import { BacklogPage } from "@/components/studio/backlog-page";
import { CurrentStatePage } from "@/components/studio/current-state-page";
import { GapAnalysisPage } from "@/components/studio/gap-analysis-page";
import { useBreakdownToast } from "@/components/studio/review-toast";
import { SourcesPage } from "@/components/studio/sources-page";
import { type BacklogMode, StudioNav, type StudioPageKey } from "@/components/studio/studio-nav";
import { StudioSettings } from "@/components/studio/studio-settings";
import { nextStep } from "@/components/studio/studio-steps";
import { SynthesizePage } from "@/components/studio/synthesize-page";
import { VisionPage } from "@/components/studio/vision-page";
import { Skeleton } from "@/components/ui/skeleton";
import { useStudio, useStudioEnabled } from "@/lib/studio";
import { useViewport } from "@/lib/viewport";

/** Where a project's studio opens: at the next thing to do, else the backlog. */
export function landingPage(view: StudioView): StudioPageKey {
  const next = nextStep(view)?.page;
  if (next && next !== "factory") return next;
  if (view.doc.scans[0]?.status === "running") return "synthesize";
  return view.doc.domains.length > 0 ? "backlog" : "current";
}

function Body({
  projectId,
  page,
  view,
  mode,
  change,
  cap,
}: {
  projectId: string;
  page: StudioPageKey;
  view: StudioView;
  mode: BacklogMode;
  change?: string;
  cap?: string;
}) {
  if (page === "settings") return <StudioSettings projectId={projectId} view={view} />;
  if (page === "current") return <CurrentStatePage projectId={projectId} view={view} />;
  if (page === "parity") return <GapAnalysisPage projectId={projectId} view={view} />;
  if (page === "vision") return <VisionPage projectId={projectId} view={view} />;
  if (page === "sources" || page === "evidence") {
    // The old Findings tab is gone: each source's findings open from its row.
    return <SourcesPage projectId={projectId} view={view} />;
  }
  if (page === "synthesize" || page === "scans" || page === "review") {
    // One component for both, so a change's "See the whole debate" opens the right run.
    return (
      <SynthesizePage
        projectId={projectId}
        view={view}
        review={page === "review"}
        change={change}
      />
    );
  }
  return <BacklogPage projectId={projectId} view={view} mode={mode} capabilityId={cap} />;
}

/**
 * Product Studio for one project: its four steps are in the app's sidebar, or over the page on phones.
 */
export function StudioPage({
  projectId,
  page,
  mode = "heatmap",
  change,
  cap,
}: {
  projectId: string;
  page?: StudioPageKey;
  mode?: BacklogMode;
  /** The gap or question Decisions opens at. */
  change?: string;
  /** The capability whose work the backlog shows. */
  cap?: string;
}) {
  // On wider screens the app's sidebar lists the studio's pages; phones get its strip of steps.
  const { drawerNav } = useViewport();
  const enabled = useStudioEnabled();
  const { data: view, isPending, error } = useStudio(projectId, enabled);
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
    body = (
      <Body projectId={projectId} page={open} view={view} mode={mode} change={change} cap={cap} />
    );
  }
  return (
    <ProjectFrame projectId={projectId} section="studio">
      <div className="flex min-h-0 flex-1 flex-col">
        {<StudioNav projectId={projectId} page={open} view={view} settings={drawerNav} />}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto scroll-thin">
          {body}
        </div>
      </div>
    </ProjectFrame>
  );
}
