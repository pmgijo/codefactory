import { type StudioView, undrafted } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Download, Radar, X } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";
import { storyRows } from "@/lib/studio-backlog";
import { download, ruleInventoryCsv } from "@/lib/studio-legacy";
import { cn } from "@/lib/utils";
import { BacklogHeatmap } from "./backlog-heatmap";
import { BacklogList } from "./backlog-list";
import { FactoryOff } from "./factory-off";
import { GapBanner } from "./gap-banner";
import { HandToFactory } from "./hand-dialog";
import { LegacyOverview } from "./legacy-overview";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";
import type { BacklogMode } from "./studio-nav";
import { SynthesizeButton } from "./synth-bits";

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
          Add one to the target vision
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
            Change them in the target vision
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
  capabilityId,
}: {
  projectId: string;
  view: StudioView;
  mode: BacklogMode;
  /** Show only this capability's work, in the list, with a chip to see everything again. */
  capabilityId?: string;
}) {
  const rows = storyRows(view.doc, view.progress);
  const only = capabilityId
    ? view.doc.domains.flatMap((d) =>
        d.capabilities.filter((c) => c.id === capabilityId).map((c) => ({ d, c })),
      )[0]
    : undefined;
  const params = { projectId };
  return (
    <>
      <StudioHeader projectId={projectId} view={view} page="backlog" title="Backlog">
        {view.legacy.inventory.length > 0 && (
          <Button
            variant="outline"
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
            aria-current={mode !== "list" ? "page" : undefined}
            className={cn(TOGGLE, mode !== "list" && "bg-accent font-medium text-foreground")}
          >
            Heatmap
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
        <DraftGapStories projectId={projectId} view={view} />
        {view.handoff.note &&
          rows.some((r) => r.stage === "accepted" || r.stage === "in_factory") && (
            <FactoryOff projectId={projectId} note={view.handoff.note} />
          )}
        {view.doc.domains.length > 0 && (
          <QualityBar items={view.vision.qualityBar} projectId={projectId} />
        )}
      </StudioGuide>
      <GapBanner projectId={projectId} view={view} />
      <LegacyOverview projectId={projectId} view={view} />
      {view.doc.domains.length === 0 ? (
        <EmptyState icon={<Radar />} title="Nothing to build yet" className="flex-1">
          Find the gaps first. What you accept there shows here, ready to send to be built.
          <div className="mt-3 flex justify-center gap-2">
            <SynthesizeButton projectId={projectId} view={view} />
          </div>
        </EmptyState>
      ) : only ? (
        <>
          <div className="flex shrink-0 items-center gap-2 px-5 pt-2 text-xs">
            <span className="text-muted-foreground">Showing the work of</span>
            <Link
              to="/projects/$projectId/studio"
              params={params}
              search={{ page: "backlog", mode: "list" }}
              className="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 py-0.5 pr-1.5 pl-2.5 font-medium text-primary hover:bg-primary/15"
              title="See all the work again"
              data-testid="studio-backlog-only"
            >
              {only.d.name} › {only.c.name}
              <X className="size-3.5" />
            </Link>
          </div>
          <BacklogList
            key={only.c.id}
            projectId={projectId}
            view={view}
            capabilityId={only.c.id}
            actions={(selected, clear) => (
              <HandToFactory projectId={projectId} view={view} rows={selected} onDone={clear} />
            )}
          />
        </>
      ) : mode === "list" ? (
        <BacklogList
          projectId={projectId}
          view={view}
          actions={(selected, clear) => (
            <HandToFactory projectId={projectId} view={view} rows={selected} onDone={clear} />
          )}
        />
      ) : (
        <BacklogHeatmap projectId={projectId} view={view} />
      )}
    </>
  );
}

/**
 * Gaps accepted before Plan drafted a story for each: one button drafts them, never on its own,
 * so what was decided earlier stays as it is. Each lands as proposed, to say yes or no to.
 */
function DraftGapStories({ projectId, view }: { projectId: string; view: StudioView }) {
  const draft = useStudioCommand(projectId, (c, id) => c.studio.draftGapStories(id), {
    success: "Drafted. Each story waits in the list under To decide.",
  });
  const n = undrafted(view.doc.domains, view.doc.changes).length;
  if (n === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="studio-draft-gaps">
      <span className="text-muted-foreground">
        {n} accepted {n === 1 ? "gap has" : "gaps have"} no story to build {n === 1 ? "it" : "them"}{" "}
        yet.
      </span>
      <Button size="xs" variant="outline" disabled={draft.isPending} onClick={draft.mutate}>
        Draft stories for these
      </Button>
    </div>
  );
}

/**
 * The new work in the backlog, which arrives through Decisions: accepting a gap there is the yes
 * to its stories, so they are ready to send. What the code already does shows in the tiles below.
 */
function BacklogMakeup({ projectId, view }: { projectId: string; view: StudioView }) {
  const caps = view.doc.domains.flatMap((d) => d.capabilities);
  const stories = caps.flatMap((c) => c.epics.flatMap((e) => e.stories));
  const ready = stories.filter((s) => s.status === "accepted").length;
  const waiting = stories.filter((s) => s.status === "proposed").length;
  const handed = stories.filter((s) => s.status === "handed").length;
  if (caps.length === 0) return null;
  return (
    <div className="text-xs" data-testid="studio-backlog-makeup">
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
              Decisions
            </Link>
            .
          </span>
        ) : (
          <span className="text-muted-foreground">
            what you accepted: {ready} ready for the factory
            {waiting ? `, ${waiting} waiting for your yes` : ""}
            {handed ? `, ${handed} already sent` : ""}.
          </span>
        )}
      </p>
    </div>
  );
}
