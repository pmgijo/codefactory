import type { StudioCapability, StudioDomain, StudioView } from "@codefactory/contracts";
import { History } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { capabilitySummary, storyRows } from "@/lib/studio-backlog";
import { legacyFeatures } from "@/lib/studio-legacy";
import { cn } from "@/lib/utils";
import { CapabilityPanel } from "./capability-panel";
import { HandToFactory } from "./hand-dialog";
import { C, Impact, type Mark, StatusMark } from "./node-parts";
import { Legend, NeedsYou } from "./node-widgets";
import { BreakDownButton } from "./synth-bits";

type Filter = "all" | "impact" | "partial" | "missing" | "decide";

const IMPACT_LEVEL = { high: 3, medium: 2, low: 1 } as const;

/** A tile's fill and border for its state: green when built, amber when partly, dashed when not. */
const TILE: Record<"done" | "partial" | "missing", CSSProperties> = {
  done: { background: "rgba(76,195,138,0.12)", border: "1px solid rgba(76,195,138,0.35)" },
  partial: { background: "rgba(242,181,75,0.10)", border: "1px solid rgba(242,181,75,0.35)" },
  missing: { background: C.card, border: "1px dashed var(--st-rejected)" },
};

/**
 * The backlog as a capability heatmap: one column per domain, a tile per capability coloured by
 * how far it is built, so the gaps stand out at a glance and hundreds of capabilities still fit.
 * Columns wrap to the panel's width. A tile opens the capability's epics and stories beside it.
 */
export function BacklogHeatmap({ projectId, view }: { projectId: string; view: StudioView }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  // Capabilities ticked for sending to the factory; their accepted stories go.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const pick = (ids: string[], on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const pickedRows = storyRows(view.doc, view.progress).filter((r) => picked.has(r.capability.id));
  const ready = pickedRows.filter((r) => r.story.status === "accepted").length;
  const domains = view.doc.domains;
  const progress = view.progress;
  const legacy = new Set<string>();
  for (const { feature } of legacyFeatures(view)) {
    if (feature.capabilityId) legacy.add(feature.capabilityId);
  }
  const info = (c: StudioCapability) => {
    const sum = capabilitySummary(c, progress);
    const mark: "done" | "partial" | "missing" = sum.look === "built" ? "done" : sum.look;
    return { sum, mark };
  };
  const passes = (c: StudioCapability) => {
    const { mark, sum } = info(c);
    if (filter === "all") return true;
    if (filter === "impact") return mark !== "done" && c.gap?.impact === "high";
    if (filter === "decide") return sum.toDecide > 0;
    return mark === filter;
  };
  const all = domains.flatMap((d) => d.capabilities);
  const built = all.filter((c) => info(c).mark === "done").length;
  const partial = all.filter((c) => info(c).mark === "partial").length;
  const pctAll = Math.round(((built + partial / 2) / Math.max(1, all.length)) * 100);
  const capability = all.find((c) => c.id === selected);

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
          <span className="text-xs text-muted-foreground">
            <b className="font-medium text-foreground">{pctAll}%</b> built · {domains.length}{" "}
            domains · {all.length} capabilities
          </span>
          <NeedsYou
            toDecide={all.reduce((a, c) => a + info(c).sum.toDecide, 0)}
            highGaps={all.filter((c) => info(c).mark !== "done" && c.gap?.impact === "high").length}
            onDecide={() => setFilter("decide")}
            onGaps={() => setFilter("impact")}
          />
          <div className="ml-auto flex items-center gap-3">
            <span className="text-2xs text-muted-foreground">Each box is a capability</span>
            <Legend />
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Show
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
              className="h-[26px] rounded-[5px] border border-input bg-background px-2 text-xs text-foreground"
            >
              <option value="all">Everything</option>
              <option value="impact">High impact gaps</option>
              <option value="decide">Waiting on your yes</option>
              <option value="partial">Partly built only</option>
              <option value="missing">Not started only</option>
            </select>
          </label>
        </div>
        {picked.size > 0 && (
          <div
            className="flex shrink-0 items-center gap-3 border-y border-border bg-accent/40 px-5 py-1.5"
            data-testid="studio-heatmap-selection"
          >
            <span className="text-xs">
              {picked.size} {picked.size === 1 ? "capability" : "capabilities"} selected · {ready}{" "}
              accepted {ready === 1 ? "story" : "stories"} ready to send
            </span>
            <button
              type="button"
              onClick={() => setPicked(new Set())}
              className="text-2xs text-muted-foreground hover:text-foreground"
            >
              Clear
            </button>
            <div className="ml-auto">
              <HandToFactory
                projectId={projectId}
                view={view}
                rows={pickedRows}
                onDone={() => setPicked(new Set())}
              />
            </div>
          </div>
        )}
        <div
          className="min-h-0 flex-1 overflow-auto px-5 pt-1 pb-4 scroll-thin"
          style={{ color: C.text }}
          data-testid="studio-heatmap"
        >
          <div className="[column-gap:1.25rem] [columns:208px]">
            {domains.map((d) => (
              <DomainColumn
                key={d.id}
                domain={d}
                info={info}
                passes={passes}
                legacy={legacy}
                selected={selected}
                onSelect={(id) => setSelected(id === selected ? null : id)}
                picked={picked}
                onPick={pick}
                breakDown={(c) =>
                  c.state !== "built" && c.epics.length === 0 ? (
                    <BreakDownButton projectId={projectId} view={view} capabilityId={c.id} />
                  ) : null
                }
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

function DomainColumn({
  domain,
  info,
  passes,
  legacy,
  selected,
  onSelect,
  picked,
  onPick,
  breakDown,
}: {
  domain: StudioDomain;
  info: (c: StudioCapability) => {
    mark: "done" | "partial" | "missing";
    sum: { toDecide: number };
  };
  passes: (c: StudioCapability) => boolean;
  legacy: Set<string>;
  selected: string | null;
  onSelect: (id: string) => void;
  picked: Set<string>;
  onPick: (ids: string[], on: boolean) => void;
  /** The Break down button for a capability with nothing under it yet. */
  breakDown: (c: StudioCapability) => ReactNode;
}) {
  const marks = domain.capabilities.map((c) => info(c).mark);
  const done = marks.filter((m) => m === "done").length;
  const partial = marks.filter((m) => m === "partial").length;
  const n = Math.max(1, marks.length);
  const pct = Math.round(((done + partial / 2) / n) * 100);
  const breakdown = `${done} built, ${partial} partial, ${marks.length - done - partial} not started`;
  return (
    <section aria-label={domain.name} className="mb-6 flex break-inside-avoid flex-col gap-1.5">
      <header className="pb-1">
        <div className="flex items-baseline gap-2">
          <h3 className="min-w-0 flex-1 truncate text-xs font-medium" title={domain.name}>
            {domain.name}
          </h3>
          {domain.capabilities.length > 0 && (
            <button
              type="button"
              className="text-2xs text-muted-foreground hover:text-foreground"
              onClick={() => {
                const ids = domain.capabilities.map((c) => c.id);
                onPick(ids, !ids.every((id) => picked.has(id)));
              }}
            >
              {domain.capabilities.every((c) => picked.has(c.id)) ? "Clear" : "Select all"}
            </button>
          )}
          <span className="text-2xs tabular-nums" style={{ color: C.soft }}>
            {pct}%
          </span>
        </div>
        <div
          className="mt-1.5 flex h-1 overflow-hidden rounded-full"
          title={breakdown}
          style={{ background: "var(--st-bar)" }}
        >
          <span style={{ width: `${(done / n) * 100}%`, background: C.done }} />
          <span style={{ width: `${(partial / n) * 100}%`, background: C.partial }} />
        </div>
      </header>
      {domain.capabilities.length === 0 && (
        <p className="px-1 pb-1 text-2xs" style={{ color: C.faint }}>
          No capabilities yet
        </p>
      )}
      {domain.capabilities.map((c) => {
        const { mark, sum } = info(c);
        const on = selected === c.id;
        const action = breakDown(c);
        return (
          <div
            key={c.id}
            data-look={mark}
            className="group relative flex flex-col rounded-md transition-[filter] hover:brightness-125"
            style={{
              ...TILE[mark],
              ...(on
                ? { border: `1px solid ${C.partial}`, boxShadow: "0 0 0 3px rgba(242,181,75,0.15)" }
                : {}),
              opacity: passes(c) ? 1 : 0.25,
              color: C.text,
            }}
          >
            <input
              type="checkbox"
              aria-label={`Select ${c.name} to send to the factory`}
              checked={picked.has(c.id)}
              onChange={(e) => onPick([c.id], e.target.checked)}
              className={cn(
                "absolute top-2 right-2 z-10 size-3.5",
                picked.size === 0 && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
              )}
            />
            <button
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(c.id)}
              className="flex flex-col gap-1 px-2.5 py-2 text-left"
            >
              <span className="flex items-center gap-2">
                <StatusMark mark={mark as Mark} />
                <span className="line-clamp-2 min-w-0 flex-1 text-xs leading-4 font-medium">
                  {c.name}
                </span>
              </span>
              {(mark !== "done" || c.epics.length > 0 || legacy.has(c.id)) && (
                <span className="flex items-center gap-2 pl-5 text-2xs" style={{ color: C.muted }}>
                  {(mark !== "done" || c.epics.length > 0) && (
                    <span>
                      {c.epics.length === 0
                        ? "No epics yet"
                        : `${c.epics.length} epic${c.epics.length === 1 ? "" : "s"}`}
                    </span>
                  )}
                  {sum.toDecide > 0 && (
                    <span
                      className="flex items-center gap-1"
                      style={{ color: "var(--st-yes-text)" }}
                    >
                      <span className="size-1.5 rounded-full" style={{ background: C.yes }} />
                      {sum.toDecide} to decide
                    </span>
                  )}
                  {legacy.has(c.id) && (
                    <span className="flex items-center gap-0.5" title="Legacy features map to it">
                      <History size={10} /> Legacy
                    </span>
                  )}
                  {mark !== "done" && c.gap && (
                    <span className="ml-auto">
                      <Impact level={IMPACT_LEVEL[c.gap.impact]} label="" />
                    </span>
                  )}
                </span>
              )}
            </button>
            {action && <div className="px-2.5 pb-2 pl-7.5">{action}</div>}
          </div>
        );
      })}
    </section>
  );
}
