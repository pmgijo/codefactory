import type {
  StudioCapability,
  StudioDomain,
  StudioGap,
  StudioStoryProgress,
  StudioView,
} from "@codefactory/contracts";
import { ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { type CapabilityLook, capabilitySummary, storyStage } from "@/lib/studio-backlog";
import { cn } from "@/lib/utils";
import { StageChip, StoryDetail, sourceLabel } from "./story-detail";

const LOOK_LABEL: Record<CapabilityLook, string> = {
  built: "Built",
  partial: "Partly built",
  missing: "Missing",
};

/** A capability's mark: green when built, half when partly built, an outline when missing. */
function LookMark({ look }: { look: CapabilityLook }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2.5 shrink-0 rounded-[3px] border",
        look === "built" && "border-status-done bg-status-done",
        look === "partial" &&
          "border-muted-foreground bg-[linear-gradient(90deg,var(--muted-foreground)_50%,transparent_50%)]",
        look === "missing" && "border-muted-foreground/60",
      )}
    />
  );
}

const IMPACT_LEVEL: Record<StudioGap["impact"], number> = { high: 3, medium: 2, low: 1 };

/** Three bars, filled up to the gap's impact; the brightest grey is high impact. */
function ImpactBars({ gap }: { gap: StudioGap | null }) {
  if (!gap) return null;
  const level = IMPACT_LEVEL[gap.impact];
  return (
    <span className="flex items-end gap-[2px]" title={`${gap.impact} impact`}>
      <span className="sr-only">{gap.impact} impact</span>
      {[1, 2, 3].map((n) => (
        <span
          key={n}
          aria-hidden="true"
          className={cn(
            "w-[3px] rounded-[1px]",
            n === 1 ? "h-1.5" : n === 2 ? "h-2" : "h-2.5",
            n <= level
              ? level === 3
                ? "bg-foreground"
                : "bg-muted-foreground"
              : "bg-muted-foreground/25",
          )}
        />
      ))}
    </span>
  );
}

type Show = "all" | "gaps" | "high";

function CapabilityTile({
  capability,
  progress,
  selected,
  onSelect,
}: {
  capability: StudioCapability;
  progress: Record<string, StudioStoryProgress>;
  selected: boolean;
  onSelect: () => void;
}) {
  const sum = capabilitySummary(capability, progress);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      data-look={sum.look}
      className={cn(
        "flex w-full flex-col gap-1 rounded-md border border-border bg-card px-2.5 py-2 text-left transition-colors hover:border-input hover:bg-accent/50",
        selected && "border-primary ring-1 ring-primary",
        sum.look === "built" && "border-status-done/40",
      )}
    >
      <span className="flex w-full items-center gap-2">
        <LookMark look={sum.look} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{capability.name}</span>
        <ImpactBars gap={sum.look === "built" ? null : capability.gap} />
      </span>
      <span className="flex flex-wrap gap-x-2 pl-4.5 text-2xs text-muted-foreground">
        <span>{LOOK_LABEL[sum.look]}</span>
        {sum.toDecide > 0 && <span className="text-violet-400">{sum.toDecide} to decide</span>}
        {sum.inFactory > 0 && <span>{sum.inFactory} in factory</span>}
        {sum.merged > 0 && sum.look !== "built" && (
          <span>
            {sum.merged} of {sum.total} merged
          </span>
        )}
      </span>
    </button>
  );
}

function DomainBlock({
  domain,
  progress,
  show,
  selectedId,
  onSelect,
}: {
  domain: StudioDomain;
  progress: Record<string, StudioStoryProgress>;
  show: Show;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const visible = domain.capabilities.filter((c) => {
    const look = capabilitySummary(c, progress).look;
    if (show === "gaps") return look !== "built";
    if (show === "high") return look !== "built" && c.gap?.impact === "high";
    return true;
  });
  if (visible.length === 0) return null;
  const built = domain.capabilities.filter(
    (c) => capabilitySummary(c, progress).look === "built",
  ).length;
  return (
    <section className="space-y-1.5" data-testid="studio-domain">
      <header className="flex items-baseline gap-2 px-0.5">
        <h3 className="text-xs font-semibold">{domain.name}</h3>
        <span className="text-2xs text-muted-foreground tabular-nums">
          {built} of {domain.capabilities.length} built
        </span>
      </header>
      <div className="space-y-1">
        {visible.map((c) => (
          <CapabilityTile
            key={c.id}
            capability={c}
            progress={progress}
            selected={c.id === selectedId}
            onSelect={() => onSelect(c.id)}
          />
        ))}
      </div>
    </section>
  );
}

/** The selected capability: its gap, its epics (with their source) and their stories. */
function CapabilityPanel({
  projectId,
  capability,
  progress,
  onClose,
}: {
  projectId: string;
  capability: StudioCapability;
  progress: Record<string, StudioStoryProgress>;
  onClose: () => void;
}) {
  const [openStory, setOpenStory] = useState<string | null>(null);
  const sum = capabilitySummary(capability, progress);
  return (
    <aside
      aria-label={capability.name}
      className="flex w-[380px] shrink-0 flex-col border-l border-border bg-panel"
      data-testid="studio-capability-panel"
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
        <LookMark look={sum.look} />
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-medium">{capability.name}</h3>
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 scroll-thin">
        <div className="space-y-1">
          <p className="text-2xs text-muted-foreground">{LOOK_LABEL[sum.look]}</p>
          {capability.summary && <p className="text-xs">{capability.summary}</p>}
          {capability.gap && sum.look !== "built" && (
            <p className="flex items-center gap-2 text-xs">
              <ImpactBars gap={capability.gap} />
              <span>{capability.gap.line}</span>
            </p>
          )}
        </div>
        {capability.epics.length === 0 && (
          <p className="text-xs text-muted-foreground">No epics proposed for this capability.</p>
        )}
        {capability.epics.map((epic) => (
          <section key={epic.id} className="space-y-1">
            <header>
              <h4 className="text-xs font-semibold">{epic.title}</h4>
              <p className="text-2xs text-muted-foreground">Source: {sourceLabel(epic)}</p>
            </header>
            <ul className="border-t border-border">
              {epic.stories.map((story) => {
                const open = openStory === story.id;
                return (
                  <li key={story.id} className="border-b border-border">
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setOpenStory(open ? null : story.id)}
                      className="flex min-h-9 w-full items-center gap-2 py-1.5 text-left text-xs hover:text-foreground"
                    >
                      <ChevronRight
                        className={cn(
                          "size-3 shrink-0 text-muted-foreground transition-transform",
                          open && "rotate-90",
                        )}
                      />
                      <span className="min-w-0 flex-1">{story.title}</span>
                      <StageChip stage={storyStage(story, progress[story.id])} />
                    </button>
                    {open && (
                      <div className="pb-3 pl-5">
                        <StoryDetail
                          projectId={projectId}
                          epic={epic}
                          story={story}
                          progress={progress[story.id]}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}

/**
 * The backlog as a map: each domain with its capabilities, marked built (green), partly built
 * or missing, with the gap's impact as bars and what waits on you. A capability opens its epics
 * and stories beside the map.
 */
export function BacklogMap({ projectId, view }: { projectId: string; view: StudioView }) {
  const [show, setShow] = useState<Show>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const capability = view.doc.domains.flatMap((d) => d.capabilities).find((c) => c.id === selected);
  return (
    <div className="flex min-h-0 flex-1">
      <div className="min-w-0 flex-1 overflow-y-auto scroll-thin">
        <div className="flex items-center gap-1 border-b border-border px-5 py-1.5">
          <span className="mr-1 text-2xs text-muted-foreground">Show</span>
          {(
            [
              ["all", "All"],
              ["gaps", "Gaps"],
              ["high", "High impact gaps"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={show === key}
              onClick={() => setShow(key)}
              className={cn(
                "h-6 rounded-[5px] px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground",
                show === key && "bg-accent font-medium text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          className="grid gap-5 p-5 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]"
          data-testid="studio-map"
        >
          {view.doc.domains.map((d) => (
            <DomainBlock
              key={d.id}
              domain={d}
              progress={view.progress}
              show={show}
              selectedId={selected}
              onSelect={setSelected}
            />
          ))}
        </div>
      </div>
      {capability && (
        <CapabilityPanel
          key={capability.id}
          projectId={projectId}
          capability={capability}
          progress={view.progress}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
