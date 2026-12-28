import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Download, Radar } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { storyRows } from "@/lib/studio-backlog";
import { download, ruleInventoryCsv } from "@/lib/studio-legacy";
import { cn } from "@/lib/utils";
import { BacklogHeatmap } from "./backlog-heatmap";
import { BacklogList } from "./backlog-list";
import { BacklogMap } from "./backlog-map";
import { BacklogNodes } from "./backlog-nodes";
import { HandToFactory } from "./hand-dialog";
import { LegacyOverview } from "./legacy-overview";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";
import type { BacklogMode } from "./studio-nav";
import { pendingChanges, SynthesizeButton } from "./synth-bits";

const TOGGLE =
  "flex h-6 items-center rounded-[4px] px-2 text-xs text-muted-foreground hover:text-foreground";

/**
 * The app-wide requirements (the vision file's quality bar): they belong to no one capability,
 * so they sit above the backlog, and each handed story carries them as acceptance criteria.
 */
function QualityBar({ items, projectId }: { items: string[]; projectId: string }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No quality bar yet: requirements for every story, such as security or accessibility.{" "}
        <Link
          to="/projects/$projectId/studio"
          params={{ projectId }}
          search={{ page: "vision" }}
          className="text-primary hover:underline"
        >
          Add one to the vision
        </Link>
      </p>
    );
  }
  return (
    <div className="text-xs" data-testid="studio-quality-bar">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-left text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={cn("-ml-0.5 size-3 transition-transform", open && "rotate-90")} />
        {items.length} quality {items.length === 1 ? "requirement applies" : "requirements apply"}{" "}
        to every story
      </button>
      {open && (
        <div className="mt-1.5 space-y-1 pl-5">
          <ul className="space-y-0.5">
            {items.map((q) => (
              <li key={q} className="flex gap-2">
                <span className="text-muted-foreground">•</span>
                {q}
              </li>
            ))}
          </ul>
          <Link
            to="/projects/$projectId/studio"
            params={{ projectId }}
            search={{ page: "vision" }}
            className="text-2xs text-muted-foreground hover:text-foreground"
          >
            Change them in the vision
          </Link>
        </div>
      )}
    </div>
  );
}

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
  const pending = pendingChanges(view.doc).length;
  const params = { projectId };
  return (
    <>
      <StudioHeader title="Backlog">
        {view.legacy.inventory.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => download("legacy-business-rules.csv", ruleInventoryCsv(view))}
          >
            <Download /> Export rules
          </Button>
        )}
        {mode !== "list" && view.doc.domains.length > 0 && (
          <HandToFactory
            projectId={projectId}
            view={view}
            rows={rows}
            onDone={() => undefined}
            variant="outline"
          />
        )}
        <div className="flex rounded-md border border-input p-0.5" data-testid="studio-mode">
          <Link
            to="/projects/$projectId/studio"
            params={params}
            search={{ page: "backlog", mode: "heatmap" }}
            aria-current={mode === "heatmap" ? "page" : undefined}
            className={cn(TOGGLE, mode === "heatmap" && "bg-accent font-medium text-foreground")}
          >
            Heatmap
          </Link>
          <Link
            to="/projects/$projectId/studio"
            params={params}
            search={{ page: "backlog", mode: "nodes" }}
            aria-current={mode === "nodes" ? "page" : undefined}
            className={cn(TOGGLE, mode === "nodes" && "bg-accent font-medium text-foreground")}
          >
            Nodes
          </Link>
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
      <StudioGuide projectId={projectId} view={view} page="backlog">
        <BacklogMakeup projectId={projectId} view={view} />
        {pending > 0 && (
          <p className="text-xs text-muted-foreground" data-testid="studio-changes-banner">
            {pending} proposed {pending === 1 ? "change isn't" : "changes aren't"} on this map yet.{" "}
            <Link
              to="/projects/$projectId/studio"
              params={params}
              search={{ page: "review" }}
              className="text-primary hover:underline"
            >
              Review them
            </Link>
          </p>
        )}
        {view.handoff.note &&
          rows.some((r) => r.stage === "accepted" || r.stage === "in_factory") && (
            <p className="text-xs text-status-waiting">{view.handoff.note}</p>
          )}
        {view.doc.domains.length > 0 && (
          <QualityBar items={view.vision.qualityBar} projectId={projectId} />
        )}
      </StudioGuide>
      <LegacyOverview projectId={projectId} view={view} />
      {view.doc.domains.length === 0 ? (
        <EmptyState icon={<Radar />} title="No backlog yet" className="flex-1">
          Add sources, then press Synthesize. A panel of specialists weighs your vision, the
          findings from your sources and the code, debates, and builds the domains, capabilities,
          epics and stories.
          <div className="mt-3 flex justify-center gap-2">
            <Button size="sm" variant="outline" asChild>
              <Link to="/projects/$projectId/studio" params={params} search={{ page: "sources" }}>
                Go to Sources
              </Link>
            </Button>
            <SynthesizeButton projectId={projectId} view={view} />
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
      ) : mode === "heatmap" ? (
        <BacklogHeatmap projectId={projectId} view={view} />
      ) : mode === "map" ? (
        <BacklogMap projectId={projectId} view={view} />
      ) : (
        <BacklogNodes projectId={projectId} view={view} />
      )}
    </>
  );
}

/**
 * What the backlog holds, by where it came from: what the code already does (the map's baseline,
 * nothing for the factory), and new work, which arrives through Review. Accepting a change in
 * Review is the yes to its stories, so they're ready to send; stories from before Review existed
 * still wait for a yes here.
 */
function BacklogMakeup({ projectId, view }: { projectId: string; view: StudioView }) {
  const caps = view.doc.domains.flatMap((d) => d.capabilities);
  const built = caps.filter((c) => c.state === "built").length;
  const partial = caps.filter((c) => c.state === "partial").length;
  const stories = caps.flatMap((c) => c.epics.flatMap((e) => e.stories));
  const ready = stories.filter((s) => s.status === "accepted").length;
  const waiting = stories.filter((s) => s.status === "proposed").length;
  const handed = stories.filter((s) => s.status === "handed").length;
  if (caps.length === 0) return null;
  return (
    <div className="space-y-0.5 text-xs" data-testid="studio-backlog-makeup">
      <p>
        <span className="font-medium">From your code: {built + partial}</span>{" "}
        <span className="text-muted-foreground">
          {built} built{partial ? `, ${partial} partly built` : ""}. Nothing to do here; what's
          missing from the partly built ones waits in Review.
        </span>
      </p>
      <p>
        <span className="font-medium">New work: </span>
        {ready + waiting + handed === 0 ? (
          <span className="text-muted-foreground">
            nothing yet. Work appears here once you accept it in{" "}
            <Link
              to="/projects/$projectId/studio"
              params={{ projectId }}
              search={{ page: "review" }}
              className="text-primary hover:underline"
            >
              Review
            </Link>
            .
          </span>
        ) : (
          <span className="text-muted-foreground">
            what you accepted in Review: {ready} ready for the factory
            {waiting ? `, ${waiting} waiting for your yes` : ""}
            {handed ? `, ${handed} already sent` : ""}.
          </span>
        )}
      </p>
    </div>
  );
}
