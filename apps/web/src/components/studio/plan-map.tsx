import type { StudioCapability, StudioView } from "@codefactory/contracts";
import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { OUT_OF_FOCUS } from "./focus-bar";
import { counted, parityAreas, parityRows, type Row } from "./parity-rows";
import { PARITY_LOOK } from "./parity-tab";
import { pendingChanges } from "./synth-bits";
import { Treemap } from "./treemap";

export type PlanMapMode = "gaps" | "parity";

/** How a capability looks by its open gaps: none green, a few amber, many red. */
const GAPS_LOOK = {
  none: { label: "No open gaps", tile: "bg-status-done/45 text-foreground", dot: "bg-status-done" },
  few: { label: "1 or 2 open gaps", tile: "bg-amber-500/50 text-foreground", dot: "bg-amber-500" },
  many: {
    label: "3 or more open gaps",
    tile: "bg-status-failed/45 text-foreground",
    dot: "bg-status-failed",
  },
} as const;
type GapLevel = keyof typeof GAPS_LOOK;

const levelOf = (open: number): GapLevel => (open === 0 ? "none" : open < 3 ? "few" : "many");

/**
 * Plan's map: the same heat map as Gap analysis, the capabilities by area. In Gaps mode each
 * capability is coloured by its gaps still waiting in Decisions, and turns green as they are
 * accepted into the backlog or turned down; Gap analysis mode shows the comparison with the old
 * app. A box opens the capability, with a way to its work on the board.
 */
export function PlanMap({
  view,
  mode,
  onMode,
  onOpen,
}: {
  view: StudioView;
  mode: PlanMapMode;
  onMode: (mode: PlanMapMode) => void;
  onOpen: (capability: StudioCapability) => void;
}) {
  const rows = useMemo(() => parityRows(view), [view]);
  const open = useMemo(() => {
    const n = new Map<string, number>();
    for (const c of pendingChanges(view.doc)) {
      const id = c.capabilityId ?? c.capability?.id;
      if (id) n.set(id, (n.get(id) ?? 0) + 1);
    }
    return n;
  }, [view.doc]);
  const accepted = useMemo(() => {
    const n = new Map<string, number>();
    for (const c of view.doc.changes)
      if (c.status === "accepted") {
        const id = c.capabilityId ?? c.capability?.id;
        if (id) n.set(id, (n.get(id) ?? 0) + 1);
      }
    return n;
  }, [view.doc.changes]);
  if (rows.length === 0) return null;
  const gaps = (r: Row) => open.get(r.cap.id) ?? 0;
  const focused = counted(rows).filter((r) => r.inFocus);
  const counts = {
    none: focused.filter((r) => levelOf(gaps(r)) === "none").length,
    few: focused.filter((r) => levelOf(gaps(r)) === "few").length,
    many: focused.filter((r) => levelOf(gaps(r)) === "many").length,
  };
  const groups = parityAreas(rows).map((d) => {
    const mine = counted(d.rows);
    const left = mine.filter((r) => r.inFocus && gaps(r) > 0).length;
    return {
      key: d.id,
      label: d.name,
      meta: mode === "gaps" ? `${mine.length} · ${left} with open gaps` : `${mine.length}`,
      bar: mine.length ? 1 - left / mine.length : 0,
      items: d.rows,
    };
  });
  return (
    <section className="space-y-2" data-testid="studio-plan-map">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center rounded-md border border-border p-0.5">
          {(
            [
              ["gaps", "Gaps"],
              ["parity", "Gap analysis"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={mode === k}
              onClick={() => onMode(k)}
              className={cn(
                "h-6 rounded-[4px] px-2 text-xs text-muted-foreground hover:text-foreground",
                mode === k && "bg-accent font-medium text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <ul className="flex flex-wrap items-center gap-x-3.5 gap-y-1" aria-label="Legend">
          {mode === "gaps"
            ? (Object.keys(GAPS_LOOK) as GapLevel[]).map((k) => (
                <li key={k} className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                  <span className={cn("size-2.5 rounded-[3px]", GAPS_LOOK[k].dot)} />
                  {GAPS_LOOK[k].label}
                  <span className="text-foreground tabular-nums">{counts[k]}</span>
                </li>
              ))
            : (["matches", "different", "missing", "unsure", "not-compared", "new"] as const).map(
                (k) => (
                  <li key={k} className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                    <span className={cn("size-2.5 rounded-[3px]", PARITY_LOOK[k].dot)} />
                    {PARITY_LOOK[k].label}
                  </li>
                ),
              )}
        </ul>
      </div>
      <p className="text-2xs text-muted-foreground">
        {mode === "gaps"
          ? "Gaps adds your vision and sources on top of Gap analysis. A capability turns green as its gaps are accepted into the backlog or turned down in Decisions."
          : "The comparison of the old app with the new, as on Gap analysis."}
      </p>
      <Treemap<Row>
        label={
          mode === "gaps"
            ? "Open gaps by area and capability"
            : "Gap analysis by area and capability"
        }
        testId="studio-plan-treemap"
        groups={groups}
        value={() => 1}
        tileKey={(r) => r.key}
        tileLabel={(r) => r.cap.name}
        tileClass={(r) =>
          cn(
            mode === "gaps" ? GAPS_LOOK[levelOf(gaps(r))].tile : PARITY_LOOK[r.parity].tile,
            !r.inFocus && OUT_OF_FOCUS,
          )
        }
        info={(r) => (
          <span>
            <span className="font-medium text-foreground">{r.cap.name}</span> · {r.area} ·{" "}
            {!r.inFocus
              ? "Outside the focus"
              : mode === "gaps"
                ? `${gaps(r)} open ${gaps(r) === 1 ? "gap" : "gaps"}, ${accepted.get(r.cap.id) ?? 0} accepted`
                : PARITY_LOOK[r.parity].label}
          </span>
        )}
        hint="Point at a box to see the capability; click it to open it and see its work on the board."
        onTile={(r) => onOpen(r.cap)}
      />
    </section>
  );
}
