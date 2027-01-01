import type { StudioCapability, StudioDomain, StudioView } from "@codefactory/contracts";
import { Check, CircleDashed, CircleDot, Flame, History, LayoutGrid } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  capabilityMatches,
  capabilitySummary,
  storyMatches,
  storyRows,
} from "@/lib/studio-backlog";
import { legacyFeatures } from "@/lib/studio-legacy";
import { cn } from "@/lib/utils";
import { CapabilityPanel } from "./capability-panel";
import { HandToFactory } from "./hand-dialog";
import { C, Impact, type Mark, StatusMark } from "./node-parts";
import { SplitBar, StatChips } from "./stat-chips";
import { BreakDownButton } from "./synth-bits";

type Filter = "all" | "impact" | "done" | "partial" | "missing" | "decide";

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
  const [query, setQuery] = useState("");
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
    if (!capabilityMatches(c, query)) return false;
    if (filter === "all") return true;
    if (filter === "impact") return mark !== "done" && c.gap?.impact === "high";
    if (filter === "decide") return sum.toDecide > 0;
    return mark === filter;
  };
  const all = domains.flatMap((d) => d.capabilities);
  const built = all.filter((c) => info(c).mark === "done").length;
  const partial = all.filter((c) => info(c).mark === "partial").length;
  const missing = all.length - built - partial;
  const pctAll = Math.round(((built + partial / 2) / Math.max(1, all.length)) * 100);
  const capability = all.find((c) => c.id === selected);
  // What a search finds: the capabilities it keeps on the map, and the stories in them that match.
  const found = query.trim()
    ? {
        caps: all.filter(passes).length,
        stories: storyRows(view.doc, view.progress).filter((r) => storyMatches(r, query)).length,
      }
    : null;

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="shrink-0 space-y-1.5 px-5 pt-2.5 pb-2">
          <div className="flex items-center gap-3">
            <p className="shrink-0 text-xs">
              <b className="font-medium">{pctAll}% built</b>
              <span className="text-muted-foreground">
                {" "}
                · {all.length} capabilities in {domains.length} areas
              </span>
            </p>
            <SplitBar
              className="hidden flex-1 sm:flex"
              label={`${built} built, ${partial} partly built, ${missing} not started`}
              parts={[
                { key: "done", n: built, tone: "done" },
                { key: "partial", n: partial, tone: "partial" },
                { key: "missing", n: missing, tone: "quiet" },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Search the backlog"
              placeholder="Search, such as LMI"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-6 w-56 text-xs"
            />
            {found && (
              <span className="text-2xs text-muted-foreground tabular-nums" role="status">
                {found.caps} {found.caps === 1 ? "capability" : "capabilities"} and {found.stories}{" "}
                {found.stories === 1 ? "story match" : "stories match"}
              </span>
            )}
          </div>
          <StatChips
            label="Show"
            at={filter}
            onPick={(f) => setFilter(f === filter ? "all" : f)}
            stats={
              [
                { key: "all", label: "All", n: all.length, tone: "quiet", icon: LayoutGrid },
                { key: "done", label: "Built", n: built, tone: "done", icon: Check },
                {
                  key: "partial",
                  label: "Partly built",
                  n: partial,
                  tone: "partial",
                  icon: CircleDot,
                },
                {
                  key: "missing",
                  label: "Not started",
                  n: missing,
                  tone: "quiet",
                  icon: CircleDashed,
                  empty: "No capability on the map is unstarted",
                },
                {
                  key: "impact",
                  label: "High impact gaps",
                  n: all.filter((c) => info(c).mark !== "done" && c.gap?.impact === "high").length,
                  tone: "missing",
                  icon: Flame,
                  empty: "No gap was rated high impact in the last plan",
                },
                {
                  key: "decide",
                  label: "Need your yes",
                  n: all.filter((c) => info(c).sum.toDecide > 0).length,
                  tone: "ask",
                  icon: CircleDashed,
                  empty: "Nothing on the map waits for your yes",
                },
              ] as const
            }
          />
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
          <div className="[column-gap:1.25rem] [columns:220px]">
            {domains
              .filter((d) => (filter === "all" && !query.trim()) || d.capabilities.some(passes))
              .map((d) => (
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
    <section
      aria-label={domain.name}
      className="group/domain mb-6 flex break-inside-avoid flex-col gap-1.5"
    >
      <header className="pb-1">
        <div className="flex items-baseline gap-2">
          <h3 className="min-w-0 flex-1 truncate text-xs font-semibold" title={domain.name}>
            {domain.name}
          </h3>
          {domain.capabilities.length > 0 && (
            <button
              type="button"
              className="text-2xs text-muted-foreground opacity-0 group-hover/domain:opacity-100 hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100"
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
      {domain.capabilities.filter(passes).map((c) => {
        const { mark, sum } = info(c);
        const on = selected === c.id;
        const action = breakDown(c);
        return (
          <div
            key={c.id}
            data-look={mark}
            className="group relative flex flex-col rounded-lg transition-[filter] hover:brightness-125"
            style={{
              ...TILE[mark],
              ...(on
                ? { border: `1px solid ${C.partial}`, boxShadow: "0 0 0 3px rgba(242,181,75,0.15)" }
                : {}),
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
              className="flex flex-col gap-1 px-2.5 py-1.5 text-left"
            >
              <span className="flex items-center gap-2">
                <StatusMark mark={mark as Mark} />
                <span className="line-clamp-2 min-w-0 flex-1 text-xs leading-4 font-medium">
                  {c.name}
                </span>
                {mark !== "done" && c.gap && <Impact level={IMPACT_LEVEL[c.gap.impact]} label="" />}
              </span>
              {mark !== "done" && c.gap?.line && (
                <span
                  className="line-clamp-2 pl-5.5 text-2xs leading-4"
                  style={{ color: C.soft }}
                  title={c.gap.line}
                >
                  {c.gap.line}
                </span>
              )}
              {(mark === "missing" || c.epics.length > 0 || legacy.has(c.id)) && (
                <span className="flex items-center gap-2 pl-5 text-2xs" style={{ color: C.muted }}>
                  {(mark === "missing" || c.epics.length > 0) && (
                    <span>
                      {c.epics.length === 0
                        ? "Not planned yet"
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
                    <span className="flex items-center gap-0.5" title="The old app does this">
                      <History size={10} /> Old app
                    </span>
                  )}
                </span>
              )}
            </button>
            {action && (
              <div className="hidden px-2.5 pb-2 pl-7.5 group-focus-within:block group-hover:block pointer-coarse:block">
                {action}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
