import {
  inFocus,
  notApplicableRules,
  type StudioCapability,
  type StudioView,
  type TraceParity,
  traceParity,
} from "@codefactory/contracts";
import { Check, ChevronRight, Loader2 } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { CapabilityTracePage } from "./capability-trace";
import { DownstreamSystems } from "./downstream-systems";
import { OUT_OF_FOCUS } from "./focus-bar";
import { NewInApp } from "./parity-decisions";
import { CompareButton, Unmatched } from "./parity-steps";
import { Treemap } from "./treemap";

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
    tile: "bg-status-waiting/45 text-foreground",
    dot: "bg-status-waiting",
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

type Row = {
  cap: StudioCapability;
  area: string;
  areaId: string;
  parity: TraceParity;
  /** Inside the project's focus (or shared); outside it, it is faint and counts as no gap. */
  inFocus: boolean;
};

/** Each capability on the map with where it stands against the old app. */
export function parityRows(view: StudioView): Row[] {
  const skip = notApplicableRules(view.legacy.inventory);
  const live = new Set(
    view.legacy.inventory.flatMap((m) =>
      m.features
        .filter((f) => f.capabilityId && f.treatment !== "retire")
        .map((f) => f.capabilityId),
    ),
  );
  return view.doc.domains.flatMap((d) =>
    d.capabilities.map((cap) => ({
      cap,
      area: d.name,
      areaId: d.id,
      inFocus: inFocus(cap.scope, view.doc.focus),
      parity: traceParity({
        hasOld: live.has(cap.id),
        parity: view.doc.parity.find((p) => p.capabilityId === cap.id),
        newInApp: cap.newInApp,
        skipRules: skip,
      }),
    })),
  );
}

const builtShare = (caps: StudioCapability[]) =>
  caps.length === 0
    ? 0
    : caps.reduce((n, c) => n + (c.state === "built" ? 1 : c.state === "partial" ? 0.5 : 0), 0) /
      caps.length;

export function ParityTab({ projectId, view }: { projectId: string; view: StudioView }) {
  const [level, setLevel] = useState<Level>({ kind: "map" });
  const ready = readiness(view);
  if (!ready.all) return <Waiting view={view} ready={ready} />;
  const rows = parityRows(view);
  if (level.kind === "trace") {
    const row = rows.find((r) => r.cap.id === level.id);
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
    const d = view.doc.domains.find((x) => x.id === level.id);
    if (d)
      return (
        <AreaList
          projectId={projectId}
          name={d.name}
          rows={rows.filter((r) => r.areaId === d.id)}
          onBack={() => setLevel({ kind: "map" })}
          onOpen={(id) => setLevel({ kind: "trace", id })}
        />
      );
  }
  return <ParityMap projectId={projectId} view={view} rows={rows} onLevel={setLevel} />;
}

function readiness(view: StudioView) {
  const cb = view.doc.codebase;
  const newRead = cb?.status === "done" || (!view.code.real && !cb);
  const reading = view.legacy.scans.some((s) => s.status === "scanning");
  const oldRead = view.legacy.inventory.length > 0 && !reading;
  const match = view.doc.legacyMatch;
  // With no code in the new app, there is nothing to match to.
  const matched = match?.status === "done" || (!view.code.real && !cb);
  return { newRead, oldRead, matched, all: newRead && oldRead && matched };
}

function Waiting({ view, ready }: { view: StudioView; ready: ReturnType<typeof readiness> }) {
  const match = view.doc.legacyMatch;
  const lines = [
    {
      done: ready.newRead,
      text: "New app read",
      note: ready.newRead ? "" : "Read it on the New app tab.",
    },
    {
      done: ready.oldRead,
      text: "Old app read",
      note: ready.oldRead ? "" : "Read it on the Old app tab.",
    },
    {
      done: ready.matched,
      now: match?.status === "matching",
      text: "Old features matched to new capabilities",
      note:
        match?.status === "matching"
          ? (match.step ?? "Matching now")
          : match?.status === "failed"
            ? `Matching stopped: ${match.error ?? "read either app again to retry"}.`
            : "Starts by itself once both apps are read.",
    },
  ];
  return (
    <div
      className="mx-auto flex max-w-md flex-col gap-3 px-6 py-14"
      data-testid="studio-parity-waiting"
    >
      <h3 className="text-sm font-medium">Parity shows once both apps are read and matched</h3>
      <p className="text-xs text-muted-foreground">
        Then each capability is coloured by how the new app compares with the old one, with anything
        matching couldn't place asked here first.
      </p>
      <ul className="space-y-2 pt-1">
        {lines.map((l) => (
          <li key={l.text} className="flex items-start gap-2 text-xs">
            {l.done ? (
              <Check className="mt-0.5 size-3.5 shrink-0 text-status-done" />
            ) : l.now ? (
              <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-primary" />
            ) : (
              <span className="mt-0.5 size-3.5 shrink-0 rounded-full border border-muted-foreground/50" />
            )}
            <span>
              <span
                className={cn(!l.done && "text-foreground/90", l.done && "text-muted-foreground")}
              >
                {l.text}
              </span>
              {!l.done && l.note && (
                <span className="block text-2xs text-muted-foreground">{l.note}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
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
  const focused = rows.filter((r) => r.inFocus);
  const counts = Object.fromEntries(
    ORDER.map((k) => [k, focused.filter((r) => r.parity === k).length]),
  ) as Record<TraceParity, number>;
  const comparable = focused.length - counts.unmatched - counts.new;
  const notApplicable = view.legacy.inventory.reduce(
    (n, m) => n + m.features.filter((f) => f.treatment === "retire").length,
    0,
  );
  const groups = view.doc.domains
    .map((d) => {
      const items = rows.filter((r) => r.areaId === d.id);
      return {
        key: d.id,
        label: d.name,
        meta: `${items.length} · ${Math.round(builtShare(d.capabilities) * 100)}% built`,
        bar: builtShare(d.capabilities),
        items,
      };
    })
    .filter((g) => g.items.length > 0);
  return (
    <div className="space-y-3 px-5 py-4" data-testid="studio-parity-tab">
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
              {compared
                ? "Comparing again skips what hasn't changed."
                : `${comparable} ${comparable === 1 ? "capability has" : "capabilities have"} old features to compare.`}
            </span>
          )}
          <CompareButton
            projectId={projectId}
            busy={checking.length > 0}
            ready={comparable > 0}
            again={compared}
          />
        </div>
      </div>
      <Treemap<Row>
        label="Parity by area and capability"
        testId="studio-parity-map"
        groups={groups}
        value={() => 1}
        tileKey={(r) => r.cap.id}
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
        onTile={(r) => onLevel({ kind: "trace", id: r.cap.id })}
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
      <Crumbs items={[{ label: "Parity", onClick: onBack }, { label: name }]} />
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
          <span>Parity with old app</span>
          <span className="sr-only">Decision</span>
        </div>
        <ul className="divide-y divide-border/60">
          {rows.map((r) => (
            <li key={r.cap.id} className={cn(cols, "px-4 py-1.5 text-xs hover:bg-muted/40")}>
              <button
                type="button"
                onClick={() => onOpen(r.cap.id)}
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
