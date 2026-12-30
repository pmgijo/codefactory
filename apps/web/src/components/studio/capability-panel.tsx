import type { StudioCapability, StudioGap, StudioView } from "@codefactory/contracts";
import { ChevronRight, Sparkles, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { type CapabilityLook, capabilitySummary, storyStage } from "@/lib/studio-backlog";
import { cn } from "@/lib/utils";
import { BrainstormPanel, type BrainstormTarget } from "./brainstorm-panel";
import { LegacyPanel } from "./legacy-panel";
import { StudioSidePanel } from "./side-panel";
import { SpecialistReview } from "./specialist-review";
import { StageChip, StoryDetail, sourceLabel } from "./story-detail";
import { BreakDownButton, evidenceFrom } from "./synth-bits";

export const LOOK_LABEL: Record<CapabilityLook, string> = {
  built: "Built",
  partial: "Partly built",
  missing: "Not started",
};

/** A capability's mark: green when built, half when partly built, an outline when missing. */
export function LookMark({ look }: { look: CapabilityLook }) {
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
export function ImpactBars({ gap }: { gap: StudioGap | null }) {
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

/**
 * Why the capability is on the map: what the synthesis panel agreed (and where a specialist still
 * disagrees), and the evidence that backs it, with how many sources that is.
 */
function CapabilityWhy({ view, capability }: { view: StudioView; capability: StudioCapability }) {
  const { doc } = view;
  const evidence = doc.evidence.filter(
    (e) => e.capabilityId === capability.id || capability.evidence.includes(e.id),
  );
  const sources = new Set(evidence.map((e) => e.sourceId)).size;
  const d = capability.decision;
  return (
    <div className="space-y-2" data-testid="studio-capability-why">
      {d?.agreed && (
        <div className="space-y-0.5 text-xs">
          <h4 className="font-medium">What the specialists agreed</h4>
          <p>{d.agreed}</p>
          {d.disagreed && (
            <p className="text-2xs text-status-waiting">Still disputed: {d.disagreed}</p>
          )}
        </div>
      )}
      {evidence.length === 0 ? (
        <p className="text-2xs text-muted-foreground">No findings back it yet</p>
      ) : (
        <details className="text-xs" open={evidence.length <= 4}>
          <summary className="cursor-pointer text-xs font-medium select-none">
            {`Backed by ${evidence.length} ${evidence.length === 1 ? "claim" : "claims"} from ${sources} ${sources === 1 ? "source" : "sources"}`}
          </summary>
          <ul className="mt-1.5 space-y-1.5">
            {evidence.slice(0, 30).map((e) => (
              <li key={e.id}>
                {e.claim}
                <span className="block text-2xs text-muted-foreground">{evidenceFrom(doc, e)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * The selected capability: its gap, its epics (with their source) and their stories, and a
 * brainstorm on the capability or any of its epics.
 */
export function CapabilityPanel({
  projectId,
  view,
  capability,
  onClose,
  actions,
}: {
  projectId: string;
  view: StudioView;
  capability: StudioCapability;
  onClose: () => void;
  /** More to do with it, under its name (such as seeing its work on the board). */
  actions?: ReactNode;
}) {
  const progress = view.progress;
  const [openStory, setOpenStory] = useState<string | null>(null);
  const [brainstorm, setBrainstorm] = useState<BrainstormTarget | null>(null);
  const sum = capabilitySummary(capability, progress);
  return (
    <StudioSidePanel label={capability.name} testId="studio-capability-panel">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
        <LookMark look={sum.look} />
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium" title={capability.name}>
          {capability.name}
        </h3>
        {!brainstorm && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setBrainstorm({ kind: "capability", id: capability.id, name: capability.name })
            }
          >
            <Sparkles /> Brainstorm
          </Button>
        )}
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          {actions}
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 scroll-thin">
        {brainstorm ? (
          <BrainstormPanel
            projectId={projectId}
            view={view}
            target={brainstorm}
            onBack={() => setBrainstorm(null)}
          />
        ) : (
          <>
            <div className="space-y-1">
              <p className="text-2xs text-muted-foreground">{LOOK_LABEL[sum.look]}</p>
              {capability.summary && <p className="text-xs">{capability.summary}</p>}
              {capability.gap && sum.look !== "built" && (
                <p className="flex items-start gap-2 pt-1 text-xs">
                  <span className="flex h-4 shrink-0 items-center">
                    <ImpactBars gap={capability.gap} />
                  </span>
                  <span>{capability.gap.line}</span>
                </p>
              )}
            </div>
            <CapabilityWhy view={view} capability={capability} />
            <LegacyPanel projectId={projectId} view={view} capability={capability} />
            {capability.epics.length === 0 ? (
              <div className="space-y-2 border-t border-border pt-4 text-xs">
                <p className="text-muted-foreground">
                  {sum.look === "built"
                    ? "Built, so no epics are needed. Break it down anyway if there's more to do."
                    : "No epics yet. The specialist panel can break it into epics and stories with acceptance criteria from its evidence."}
                </p>
                <BreakDownButton
                  projectId={projectId}
                  view={view}
                  capabilityId={capability.id}
                  size="sm"
                />
              </div>
            ) : (
              <div className="flex justify-end">
                <BreakDownButton
                  projectId={projectId}
                  view={view}
                  capabilityId={capability.id}
                  label="Break down again"
                />
              </div>
            )}
            {capability.epics.map((epic) => (
              <section key={epic.id} className="space-y-1">
                <header className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <h4 className="text-xs font-medium">{epic.title}</h4>
                    <p className="text-2xs text-muted-foreground">Epic from {sourceLabel(epic)}</p>
                    {epic.decision?.agreed &&
                      epic.decision.agreed !== capability.decision?.agreed && (
                        <p className="text-2xs text-muted-foreground">
                          Panel: {epic.decision.agreed}
                        </p>
                      )}
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={`Brainstorm ${epic.title}`}
                    onClick={() => setBrainstorm({ kind: "epic", id: epic.id, name: epic.title })}
                  >
                    <Sparkles /> Brainstorm
                  </Button>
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
                          {story.kind === "bug" && (
                            <span className="shrink-0 rounded bg-status-failed/10 px-1.5 text-3xs font-medium text-status-failed">
                              Bug
                            </span>
                          )}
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
                <SpecialistReview projectId={projectId} epic={epic} />
              </section>
            ))}
          </>
        )}
      </div>
    </StudioSidePanel>
  );
}
