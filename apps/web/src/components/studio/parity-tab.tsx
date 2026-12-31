import {
  inFocus,
  type StudioCapability,
  type StudioView,
  type TraceParity,
} from "@codefactory/contracts";
import { ChevronRight, Loader2 } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { CapabilityTracePage } from "./capability-trace";
import { DownstreamSystems } from "./downstream-systems";
import { OUT_OF_FOCUS } from "./focus-bar";
import { NewInApp } from "./parity-decisions";
import { parityAreas, parityRows, type Row } from "./parity-rows";
import { CompareButton } from "./parity-steps";
import { Waiting } from "./parity-waiting";
import { time } from "./source-rows";
import { Treemap } from "./treemap";
import { Unmatched } from "./unmatched";

/**
 * Parity: how the new app stands against the old one, at a glance. A box per area of the map,
 * sized by its capabilities, with a thin bar for how much of it is built; a tile per capability,
 * coloured by what comparing found. Old features that matching couldn't place come first, as
 * questions with the agents' guess picked. A tile opens the capability's trace, an area's name
 * its list. Until both apps are read and matched, a calm checklist says what it waits for.
 */

type Level = { kind: "map" } | { kind: "area"; id: string } | { kind: "trace"; id: string };

export const PARITY_LOOK: Record<TraceParity, { label: string; tile: string; dot: string }> = {
  matches: {
    label: "Matches",
    tile: "bg-status-done/45 text-foreground",
    dot: "bg-status-done",
  },
  different: {
    label: "Different",
    tile: "bg-amber-500/50 text-foreground",
    dot: "bg-amber-500",
  },
  missing: {
    label: "Missing here",
    tile: "bg-status-failed/45 text-foreground",
    dot: "bg-status-failed",
  },
  "not-compared": {
    label: "Not compared yet",
    tile: "bg-muted text-foreground/80 outline outline-1 -outline-offset-2 outline-dashed outline-foreground/30",
    dot: "border border-dashed border-foreground/50",
  },
  new: {
    label: "New in this app",
    tile: "bg-violet-500/40 text-foreground",
    dot: "bg-violet-500",
  },
  unmatched: {
    label: "No old feature yet",
    tile: "bg-muted/50 text-muted-foreground",
    dot: "bg-muted-foreground/40",
  },
};

const ORDER: TraceParity[] = [
  "matches",
  "different",
  "missing",
  "not-compared",
  "new",
  "unmatched",
];

const builtShare = (caps: StudioCapability[]) =>
  caps.length === 0
    ? 0
    : caps.reduce((n, c) => n + (c.state === "built" ? 1 : c.state === "partial" ? 0.5 : 0), 0) /
      caps.length;

export function ParityTab({ projectId, view }: { projectId: string; view: StudioView }) {
  const [level, setLevel] = useState<Level>({ kind: "map" });
  const ready = readiness(view);
  if (!ready.all) return <Waiting projectId={projectId} view={view} ready={ready} />;
  const rows = parityRows(view);
  if (level.kind === "trace") {
    const row = rows.find((r) => r.key === level.id);
    if (row)
      return (
        <CapabilityTracePage
          projectId={projectId}
          view={view}
          capability={row.cap}
          area={row.area}
          onBack={() => setLevel({ kind: "map" })}
          onArea={() => setLevel({ kind: "area", id: row.areaId })}
        />
      );
  }
  if (level.kind === "area") {
    const d = parityAreas(rows).find((x) => x.id === level.id);
    if (d)
      return (
        <AreaList
          projectId={projectId}
          name={d.name}
          rows={d.rows}
          onBack={() => setLevel({ kind: "map" })}
          onOpen={(id) => setLevel({ kind: "trace", id })}
        />
      );
  }
  return <ParityMap projectId={projectId} view={view} rows={rows} onLevel={setLevel} />;
}

export function readiness(view: StudioView) {
  const cb = view.doc.codebase;
  const newRead = cb?.status === "done" || (!view.code.real && !cb);
  const reading = view.legacy.scans.some((s) => s.status === "scanning");
  const oldRead = view.legacy.inventory.length > 0 && !reading;
  const match = view.doc.legacyMatch;
  // Matching again after a new read keeps the map of the last match, with its progress on top.
  const before = view.legacy.inventory.some((m) => m.features.some((f) => f.capabilityId));
  // With no code in the new app, there is nothing to match to.
  const matched =
    match?.status === "done" || (Boolean(match) && before) || (!view.code.real && !cb);
  return { newRead, oldRead, matched, all: newRead && oldRead && matched };
}

function ParityMap({
  projectId,
  view,
  rows,
  onLevel,
}: {
  projectId: string;
  view: StudioView;
  rows: Row[];
  onLevel: (l: Level) => void;
}) {
  const checking = view.doc.parity.filter((p) => p.status === "checking");
  const batch = view.doc.parity.filter((p) => p.startedAt === checking[0]?.startedAt);
  const compared = view.doc.parity.some((p) => p.status === "done");
  const left = compareLeft(view);
  const focused = rows.filter((r) => r.inFocus);
  const counts = Object.fromEntries(
    ORDER.map((k) => [k, focused.filter((r) => r.parity === k).length]),
  ) as Record<TraceParity, number>;
  const comparable = focused.length - counts.unmatched - counts.new;
  const notApplicable = view.legacy.inventory.reduce(
    (n, m) => n + m.features.filter((f) => f.treatment === "retire").length,
    0,
  );
  const groups = parityAreas(rows).map((d) => {
    const share = builtShare(d.rows.map((r) => r.cap));
    return {
      key: d.id,
      label: d.name,
      meta: `${d.rows.length} · ${Math.round(share * 100)}% built`,
      bar: share,
      items: d.rows,
    };
  });
  return (
    <div className="space-y-3 px-5 py-4" data-testid="studio-parity-tab">
      <MatchingLine view={view} />
      <CompareProgress view={view} />
      <Unmatched projectId={projectId} view={view} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ul className="flex flex-wrap items-center gap-x-3.5 gap-y-1" aria-label="Legend">
          {ORDER.filter((k) => counts[k] > 0 || k !== "not-compared").map((k) => (
            <li key={k} className="flex items-center gap-1.5 text-2xs text-muted-foreground">
              <span className={cn("size-2.5 rounded-[3px]", PARITY_LOOK[k].dot)} />
              {PARITY_LOOK[k].label}
              <span className="text-foreground tabular-nums">{counts[k]}</span>
            </li>
          ))}
          <li className="flex items-center gap-1.5 text-2xs text-muted-foreground">
            <span className="h-[3px] w-3 rounded-full bg-foreground/45" /> Built
          </li>
          {notApplicable > 0 && (
            <li
              className="flex items-center gap-1.5 text-2xs text-muted-foreground"
              title="Old features marked not applicable: left behind on purpose, so they count as no gap"
            >
              <span className="text-muted-foreground line-through">Aa</span> Old features not
              applicable <span className="text-foreground tabular-nums">{notApplicable}</span>
            </li>
          )}
        </ul>
        <div className="ml-auto flex items-center gap-2">
          {checking.length > 0 ? (
            <span className="text-2xs text-muted-foreground tabular-nums">
              {batch.length - checking.length} of {batch.length} compared
            </span>
          ) : (
            <span className="text-2xs text-muted-foreground">
              {compared && left > 0
                ? `${left.toLocaleString()} ${left === 1 ? "capability is" : "capabilities are"} not compared yet; continuing skips what's done.`
                : compared
                  ? "Comparing again skips what hasn't changed."
                  : `${comparable} ${comparable === 1 ? "capability has" : "capabilities have"} old features to compare.`}
            </span>
          )}
          <CompareButton
            projectId={projectId}
            busy={checking.length > 0}
            ready={comparable > 0}
            again={compared}
            left={left}
          />
        </div>
      </div>
      <Treemap<Row>
        label="Gap analysis by area and capability"
        testId="studio-parity-map"
        groups={groups}
        value={() => 1}
        tileKey={(r) => r.key}
        tileLabel={(r) => r.cap.name}
        tileClass={(r) =>
          cn(
            PARITY_LOOK[r.parity].tile,
            !r.inFocus && OUT_OF_FOCUS,
            checking.some((p) => p.capabilityId === r.cap.id) && "animate-pulse",
          )
        }
        info={(r) => (
          <span>
            <span className="font-medium text-foreground">{r.cap.name}</span> · {r.area} ·{" "}
            {r.inFocus ? PARITY_LOOK[r.parity].label : "Outside the focus"} ·{" "}
            {r.cap.state === "partial" ? "partly built" : r.cap.state}
          </span>
        )}
        hint="Point at a tile to see the capability; click it to open its trace from the old app to the new one. Click an area's name for its list."
        onTile={(r) => onLevel({ kind: "trace", id: r.key })}
        onGroup={(id) => onLevel({ kind: "area", id })}
      />
      <DownstreamSystems projectId={projectId} view={view} />
    </div>
  );
}

export function Crumbs({ items }: { items: { label: string; onClick?: () => void }[] }) {
  return (
    <nav aria-label="Where you are" className="flex min-w-0 items-center gap-1 text-2xs">
      {items.map((c, i) => (
        <span key={c.label} className="flex min-w-0 items-center gap-1">
          {i > 0 && <ChevronRight className="size-3 shrink-0 text-muted-foreground" />}
          {c.onClick ? (
            <button
              type="button"
              onClick={c.onClick}
              className="truncate text-muted-foreground hover:text-foreground"
            >
              {c.label}
            </button>
          ) : (
            <span className="truncate font-medium">{c.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

function AreaList({
  projectId,
  name,
  rows,
  onBack,
  onOpen,
}: {
  projectId: string;
  name: string;
  rows: Row[];
  onBack: () => void;
  onOpen: (id: string) => void;
}) {
  const built = builtShare(rows.map((r) => r.cap));
  const cols = "grid grid-cols-[minmax(0,1fr)_5rem_8.5rem_minmax(0,13rem)] items-center gap-x-4";
  return (
    <div className="space-y-3 px-5 py-4" data-testid="studio-parity-area">
      <Crumbs items={[{ label: "Gap analysis", onClick: onBack }, { label: name }]} />
      <div>
        <h3 className="text-sm font-semibold">{name}</h3>
        <p className="text-2xs text-muted-foreground">
          {rows.length} {rows.length === 1 ? "capability" : "capabilities"} ·{" "}
          {Math.round(built * 100)}% built ·{" "}
          {ORDER.map((k) => [k, rows.filter((r) => r.parity === k).length] as const)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => `${n} ${PARITY_LOOK[k].label.toLowerCase()}`)
            .join(" · ")}
        </p>
      </div>
      <div className="overflow-clip rounded-lg border border-border bg-card">
        <div
          className={cn(
            cols,
            "border-b border-border bg-muted/70 px-4 py-2 text-2xs text-muted-foreground",
          )}
        >
          <span>Capability</span>
          <span>Built</span>
          <span>Against the old app</span>
          <span className="sr-only">Decision</span>
        </div>
        <ul className="divide-y divide-border/60">
          {rows.map((r) => (
            <li key={r.key} className={cn(cols, "px-4 py-1.5 text-xs hover:bg-muted/40")}>
              <button
                type="button"
                onClick={() => onOpen(r.key)}
                className="min-w-0 py-0.5 text-left"
                title="Open its trace"
              >
                <span className="block truncate font-medium hover:underline">{r.cap.name}</span>
                {r.cap.summary && (
                  <span className="block truncate text-2xs text-muted-foreground">
                    {r.cap.summary}
                  </span>
                )}
              </button>
              <span className="text-2xs text-muted-foreground">
                {r.cap.state === "partial" ? "Partly" : r.cap.state === "built" ? "Yes" : "No"}
              </span>
              <span className="flex items-center gap-1.5 text-2xs">
                <span
                  className={cn("size-2.5 shrink-0 rounded-[3px]", PARITY_LOOK[r.parity].dot)}
                />
                {PARITY_LOOK[r.parity].label}
              </span>
              <span className="flex justify-end">
                {(r.parity === "unmatched" || r.parity === "new") && (
                  <NewInApp
                    projectId={projectId}
                    capabilityId={r.cap.id}
                    newInApp={r.cap.newInApp}
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Matching running again (or stopped), over the map of the last match. */
function MatchingLine({ view }: { view: StudioView }) {
  const m = view.doc.legacyMatch;
  if (m?.status !== "matching" && m?.status !== "failed") return null;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border px-3 py-2 text-xs",
        m.status === "failed"
          ? "border-status-failed/40 bg-status-failed/10"
          : "border-primary/30 bg-primary/5",
      )}
      data-testid="studio-parity-matching"
    >
      {m.status === "matching" ? (
        <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
      ) : null}
      <span className="font-medium">
        {m.status === "matching" ? "Matching the old app to the new one again" : "Matching stopped"}
      </span>
      <span className="min-w-0 text-muted-foreground tabular-nums">
        {m.status === "matching"
          ? `${m.step ?? "Starting"} · last update ${time(m.at)}. The map shows the last match until it finishes.`
          : `${m.error ?? "Read either app again to retry."}`}
      </span>
    </div>
  );
}

/** How far the compare running now is: the capabilities of its batch done, of all. */
export function compareProgress(view: StudioView): {
  done: number;
  total: number;
  /** Compared in earlier runs: kept, and not part of this run's count. */
  before: number;
  started: string | null;
  last: string | null;
  now: { id: string; name: string; steps: { done: number; total: number } }[];
} | null {
  const checking = view.doc.parity.filter((p) => p.status === "checking");
  if (checking.length === 0) return null;
  const batch = view.doc.parity.filter((p) => p.startedAt === checking[0]?.startedAt);
  const before = view.doc.parity.filter(
    (p) => p.status === "done" && p.startedAt !== checking[0]?.startedAt,
  ).length;
  const finished = batch
    .map((p) => p.finishedAt)
    .filter((t): t is string => Boolean(t))
    .sort();
  const names = new Map(
    view.doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c.name] as const)),
  );
  // The capabilities the agents are on right now, with how far each has got.
  const now = checking.flatMap((c) =>
    c.steps
      ? [{ id: c.capabilityId, name: names.get(c.capabilityId) ?? c.capabilityId, steps: c.steps }]
      : [],
  );
  return {
    now,
    done: batch.length - checking.length,
    total: batch.length,
    before,
    started: checking[0]?.startedAt ?? null,
    last: finished.at(-1) ?? null,
  };
}

/** The compare running now, as a bar with its count, over the map. */
function CompareProgress({ view }: { view: StudioView }) {
  const p = compareProgress(view);
  if (!p) return null;
  const share = p.total ? p.done / p.total : 0;
  return (
    <div
      className="space-y-1.5 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs"
      data-testid="studio-parity-comparing"
    >
      <div className="flex flex-wrap items-center gap-x-2">
        <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
        <span className="font-medium">Comparing the old app with the new one</span>
        <span className="text-muted-foreground tabular-nums">
          {p.done.toLocaleString()} of {p.total.toLocaleString()} compared in this run (
          {Math.round(share * 100)}%)
          {p.before > 0 ? `, plus ${p.before.toLocaleString()} compared before and kept` : ""}.
          Agents check each one's business rules in both apps, a few at a time; each can take
          several minutes. You can leave this page.
        </span>
      </div>
      {p.started && (
        <p className="text-2xs text-muted-foreground">
          Started {time(p.started)}
          {p.last ? ` · last one finished ${time(p.last)}` : " · waiting for the first to finish"}
          {view.doc.homeCheck?.status === "checking"
            ? " · the agents are also placing old features, so this goes slower until that's done"
            : ""}
        </p>
      )}
      {p.now.length > 0 && (
        <ul className="space-y-0.5 text-2xs text-muted-foreground" data-testid="studio-parity-now">
          {p.now.map((n) => (
            <li key={n.id} className="flex gap-1.5 tabular-nums">
              <span className="min-w-0 truncate text-foreground">{n.name}</span>
              <span className="shrink-0">
                {n.steps.done === 0
                  ? "reading the business rules"
                  : n.steps.total > 1
                    ? `${n.steps.done} of ${n.steps.total} checks`
                    : "finishing"}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${share * 100}%` }}
        />
      </div>
    </div>
  );
}

/** How many capabilities in focus with old features aren't compared yet (all of them must be). */
export function compareLeft(view: StudioView): number {
  const withOld = new Set(
    view.legacy.inventory.flatMap((m) =>
      m.features
        .filter((f) => f.capabilityId && f.treatment !== "retire")
        .map((f) => f.capabilityId),
    ),
  );
  const done = new Set(
    view.doc.parity.filter((p) => p.status === "done").map((p) => p.capabilityId),
  );
  return view.doc.domains
    .flatMap((d) => d.capabilities)
    .filter((c) => withOld.has(c.id) && !done.has(c.id) && inFocus(c.scope, view.doc.focus)).length;
}
