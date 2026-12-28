import type {
  StudioCapability,
  StudioDomain,
  StudioStoryProgress,
  StudioView,
} from "@codefactory/contracts";
import { ChevronDown, ChevronRight, History, Maximize2, Minus, Plus } from "lucide-react";
import { type PointerEvent, useRef, useState, type WheelEvent } from "react";
import { Button } from "@/components/ui/button";
import { capabilitySummary } from "@/lib/studio-backlog";
import { isGap, legacyFeatures } from "@/lib/studio-legacy";
import { cn } from "@/lib/utils";
import { CapabilityPanel, ImpactBars, LOOK_LABEL, LookMark } from "./capability-panel";

type Show = "all" | "gaps" | "high";

/** Domains start folded once there are more than this many, so a big product reads at a glance. */
const FOLD_OVER = 4;
const ZOOM_MIN = 0.4;
const ZOOM_MAX = 2;
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));

function CapabilityTile({
  capability,
  progress,
  legacy,
  selected,
  onSelect,
}: {
  capability: StudioCapability;
  progress: Record<string, StudioStoryProgress>;
  /** Legacy features map to it: a small badge, the colour stays the target state's. */
  legacy: { features: number; gaps: number } | undefined;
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
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{capability.name}</span>
        {legacy && (
          <span
            className="flex items-center gap-0.5 rounded-sm border border-border px-1 text-2xs text-muted-foreground"
            title={`${legacy.features} legacy features, ${legacy.gaps} not yet carried over or retired`}
          >
            <History className="size-2.5" /> Legacy
          </span>
        )}
        <ImpactBars gap={sum.look === "built" ? null : capability.gap} />
      </span>
      <span className="flex flex-wrap gap-x-2 pl-4.5 text-2xs text-muted-foreground">
        <span>{LOOK_LABEL[sum.look]}</span>
        {sum.toDecide > 0 && <span className="text-violet-400">{sum.toDecide} to decide</span>}
        {legacy && legacy.gaps > 0 && (
          <span className="text-amber-400">{legacy.gaps} legacy gaps</span>
        )}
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

/** A domain's capabilities as a bar: built, partly built, missing. */
function DomainBar({ built, partial, total }: { built: number; partial: number; total: number }) {
  if (total === 0) return null;
  return (
    <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted-foreground/20">
      <span className="bg-status-done" style={{ width: `${(built / total) * 100}%` }} />
      <span style={{ width: `${(partial / total) * 100}%`, background: "var(--st-partial)" }} />
    </span>
  );
}

function DomainBlock({
  domain,
  progress,
  show,
  folded,
  onFold,
  legacy,
  selectedId,
  onSelect,
}: {
  domain: StudioDomain;
  progress: Record<string, StudioStoryProgress>;
  legacy: Map<string, { features: number; gaps: number }>;
  show: Show;
  folded: boolean;
  onFold: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const looks = domain.capabilities.map((c) => ({ c, sum: capabilitySummary(c, progress) }));
  const visible = looks.filter(({ c, sum }) => {
    if (show === "gaps") return sum.look !== "built";
    if (show === "high") return sum.look !== "built" && c.gap?.impact === "high";
    return true;
  });
  if (visible.length === 0) return null;
  const built = looks.filter((l) => l.sum.look === "built").length;
  const partial = looks.filter((l) => l.sum.look === "partial").length;
  const high = looks.filter((l) => l.sum.look !== "built" && l.c.gap?.impact === "high").length;
  const toDecide = looks.reduce((n, l) => n + l.sum.toDecide, 0);
  return (
    <section
      className="w-[280px] shrink-0 space-y-1.5 rounded-lg border border-border bg-panel p-2.5"
      data-testid="studio-domain"
    >
      <button
        type="button"
        onClick={onFold}
        aria-expanded={!folded}
        className="flex w-full flex-col gap-1.5 text-left"
      >
        <span className="flex w-full items-center gap-1.5">
          {folded ? (
            <ChevronRight className="size-3.5 text-muted-foreground" />
          ) : (
            <ChevronDown className="size-3.5 text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 truncate text-xs font-semibold">{domain.name}</span>
          <span className="text-2xs text-muted-foreground tabular-nums">
            {built} of {domain.capabilities.length} built
          </span>
        </span>
        <DomainBar built={built} partial={partial} total={domain.capabilities.length} />
        {folded && (high > 0 || toDecide > 0) && (
          <span className="flex gap-2 text-2xs text-muted-foreground">
            {high > 0 && (
              <span>
                {high} high impact {high === 1 ? "gap" : "gaps"}
              </span>
            )}
            {toDecide > 0 && <span className="text-violet-400">{toDecide} to decide</span>}
          </span>
        )}
      </button>
      {!folded && (
        <div className="space-y-1">
          {visible.map(({ c }) => (
            <CapabilityTile
              key={c.id}
              capability={c}
              progress={progress}
              legacy={legacy.get(c.id)}
              selected={c.id === selectedId}
              onSelect={() => onSelect(c.id)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** Zoom and pan of the map: a wheel with Ctrl (or a pinch) zooms, dragging the background pans. */
export function useCanvas() {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const zoomBy = (factor: number) => setZoom((z) => clampZoom(z * factor));
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
    } else {
      setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
    }
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // Only the background drags: buttons inside keep their clicks.
    if ((e.target as HTMLElement).closest("button")) return;
    drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d) setPan({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y });
  };
  const onPointerUp = () => {
    drag.current = null;
  };
  const reset = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };
  return {
    zoom,
    pan,
    zoomBy,
    reset,
    handlers: { onWheel, onPointerDown, onPointerMove, onPointerUp, onPointerLeave: onPointerUp },
  };
}

/**
 * The backlog as a map: each domain with its capabilities, marked built (green), partly built
 * or missing, with the gap's impact as bars and what waits on you. Domains fold to a bar so a
 * large product reads at a glance (folded from the start past a few); the map zooms and pans.
 * A capability opens its epics, stories and brainstorm beside the map.
 */
export function BacklogMap({ projectId, view }: { projectId: string; view: StudioView }) {
  const [show, setShow] = useState<Show>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const domains = view.doc.domains;
  const foldAtStart = domains.length > FOLD_OVER;
  // Domains the person opened or closed, against the starting state.
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const folded = (id: string) => foldAtStart !== flipped.has(id);
  const flip = (id: string) =>
    setFlipped((f) => {
      const next = new Set(f);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const allFolded = domains.every((d) => folded(d.id));
  const setAll = (fold: boolean) =>
    setFlipped(new Set(fold === foldAtStart ? [] : domains.map((d) => d.id)));
  const canvas = useCanvas();
  const legacy = new Map<string, { features: number; gaps: number }>();
  for (const { feature } of legacyFeatures(view)) {
    if (!feature.capabilityId) continue;
    const was = legacy.get(feature.capabilityId) ?? { features: 0, gaps: 0 };
    legacy.set(feature.capabilityId, {
      features: was.features + 1,
      gaps: was.gaps + (isGap(feature) ? 1 : 0),
    });
  }
  const capability = domains.flatMap((d) => d.capabilities).find((c) => c.id === selected);
  const columns = Math.max(1, Math.ceil(Math.sqrt(domains.length)));
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-1 border-b border-border px-5 py-1.5">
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
          <div className="ml-auto flex items-center gap-0.5">
            <Button size="xs" variant="ghost" onClick={() => setAll(!allFolded)}>
              {allFolded ? "Open all" : "Fold all"}
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Zoom out"
              onClick={() => canvas.zoomBy(1 / 1.2)}
            >
              <Minus />
            </Button>
            <span className="w-10 text-center text-2xs text-muted-foreground tabular-nums">
              {Math.round(canvas.zoom * 100)}%
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Zoom in"
              onClick={() => canvas.zoomBy(1.2)}
            >
              <Plus />
            </Button>
            <Button size="icon-xs" variant="ghost" aria-label="Fit the map" onClick={canvas.reset}>
              <Maximize2 />
            </Button>
          </div>
        </div>
        <div
          className="relative min-h-0 flex-1 cursor-grab overflow-hidden active:cursor-grabbing"
          data-testid="studio-map"
          {...canvas.handlers}
        >
          <div
            className="absolute top-0 left-0 grid origin-top-left gap-4 p-5"
            style={{
              gridTemplateColumns: `repeat(${columns}, 280px)`,
              alignItems: "start",
              transform: `translate(${canvas.pan.x}px, ${canvas.pan.y}px) scale(${canvas.zoom})`,
            }}
          >
            {domains.map((d) => (
              <DomainBlock
                key={d.id}
                domain={d}
                progress={view.progress}
                show={show}
                folded={folded(d.id)}
                onFold={() => flip(d.id)}
                legacy={legacy}
                selectedId={selected}
                onSelect={setSelected}
              />
            ))}
          </div>
        </div>
      </div>
      {capability && (
        <CapabilityPanel
          key={capability.id}
          projectId={projectId}
          view={view}
          capability={capability}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
