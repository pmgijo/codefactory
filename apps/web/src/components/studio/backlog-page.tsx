import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Radar } from "lucide-react";
import { EmptyState } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { storyRows } from "@/lib/studio-backlog";
import { cn } from "@/lib/utils";
import { BacklogList } from "./backlog-list";
import { BacklogMap } from "./backlog-map";
import { HandToFactory } from "./hand-dialog";
import { StudioHeader } from "./studio-header";
import type { BacklogMode } from "./studio-nav";

const TOGGLE =
  "flex h-6 items-center rounded-[4px] px-2 text-xs text-muted-foreground hover:text-foreground";

/**
 * Product Studio's Backlog: domain › capability › epic › story, as a map (where the gaps are)
 * or a list (where you review and hand stories to the factory).
 */
export function BacklogPage({
  projectId,
  view,
  mode,
}: {
  projectId: string;
  view: StudioView;
  mode: BacklogMode;
}) {
  const rows = storyRows(view.doc, view.progress);
  const toDecide = rows.filter((r) => r.stage === "proposed").length;
  const merged = rows.filter((r) => r.stage === "merged").length;
  const params = { projectId };
  return (
    <>
      <StudioHeader
        title="Backlog"
        detail={
          rows.length > 0
            ? `${rows.length} stories · ${toDecide} to decide · ${merged} merged`
            : null
        }
      >
        <div className="flex rounded-md border border-input p-0.5" data-testid="studio-mode">
          <Link
            to="/projects/$projectId/studio"
            params={params}
            search={{ page: "backlog", mode: "map" }}
            aria-current={mode === "map" ? "page" : undefined}
            className={cn(TOGGLE, mode === "map" && "bg-accent font-medium text-foreground")}
          >
            Map
          </Link>
          <Link
            to="/projects/$projectId/studio"
            params={params}
            search={{ page: "backlog", mode: "list" }}
            aria-current={mode === "list" ? "page" : undefined}
            className={cn(TOGGLE, mode === "list" && "bg-accent font-medium text-foreground")}
          >
            List
          </Link>
        </div>
      </StudioHeader>
      {view.handoff.note &&
        rows.some((r) => r.stage === "accepted" || r.stage === "in_factory") && (
          <p className="border-b border-border px-5 py-1.5 text-xs text-status-waiting">
            {view.handoff.note}
          </p>
        )}
      {view.doc.domains.length === 0 ? (
        <EmptyState icon={<Radar />} title="No backlog yet" className="flex-1">
          Run a scan from Sources. It reads your vision, your sources and the code, and proposes the
          domains, capabilities, epics and stories.
          <div className="mt-3">
            <Button size="sm" asChild>
              <Link to="/projects/$projectId/studio" params={params} search={{ page: "sources" }}>
                Go to Sources
              </Link>
            </Button>
          </div>
        </EmptyState>
      ) : mode === "list" ? (
        <BacklogList
          projectId={projectId}
          view={view}
          actions={(selected, clear) => (
            <HandToFactory projectId={projectId} view={view} rows={selected} onDone={clear} />
          )}
        />
      ) : (
        <BacklogMap projectId={projectId} view={view} />
      )}
    </>
  );
}
