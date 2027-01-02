import type { StudioView } from "@codefactory/contracts";
import { Ban, ChevronDown, ChevronRight, CircleDashed, LayoutGrid } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { distinctRecent, type Item, useBatch, useRecent } from "./feature-batch";
import { OldAppMap } from "./old-app-map";
import { time } from "./source-rows";
import { StatChips } from "./stat-chips";

/**
 * The old features set aside, found again: those parked as not in the new app yet (with any the
 * new app now seems to do, from the matching after each new read, one click to confirm), and those
 * marked not applicable, each one click to bring back.
 */

export type OldFilter = "all" | "parked" | "na";

const PAGE = 30;

export function setAside(view: StudioView) {
  const parked: Item[] = [];
  const na: Item[] = [];
  for (const m of view.legacy.inventory)
    for (const f of m.features) {
      if (f.treatment === "carry" && !f.capabilityId) parked.push({ f, m });
      else if (f.treatment === "retire") na.push({ f, m });
    }
  // What the new app now seems to do comes first.
  parked.sort(
    (a, b) =>
      Number(Boolean(b.f.suggestedCapabilityId)) - Number(Boolean(a.f.suggestedCapabilityId)),
  );
  return { parked, na };
}

export function OldFilters({
  view,
  at,
  onPick,
}: {
  view: StudioView;
  at: OldFilter;
  onPick: (f: OldFilter) => void;
}) {
  const { parked, na } = setAside(view);
  const all = view.legacy.inventory.reduce((n, m) => n + m.features.length, 0);
  return (
    <StatChips<OldFilter>
      label="Show"
      at={at}
      onPick={(k) => onPick(k === at ? "all" : k)}
      stats={[
        { key: "all", label: "All features", n: all, tone: "quiet", icon: LayoutGrid },
        {
          key: "parked",
          label: "Not in the new app yet",
          n: parked.length,
          tone: "partial",
          icon: CircleDashed,
          hint: "Old features you confirmed the new app doesn't do yet. Each new read of the new app checks them again.",
          empty: "No old feature is parked as not in the new app yet",
        },
        {
          key: "na",
          label: "Not applicable",
          n: na.length,
          tone: "quiet",
          icon: Ban,
          hint: "Old features left behind on purpose. Bring one back if that changes.",
          empty: "No old feature is marked not applicable",
        },
      ]}
    />
  );
}

export function SetAsideList({
  projectId,
  view,
  kind,
}: {
  projectId: string;
  view: StudioView;
  kind: "parked" | "na";
}) {
  const { parked, na } = useMemo(() => setAside(view), [view]);
  const items = kind === "parked" ? parked : na;
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const batch = useBatch(projectId);
  const caps = useMemo(
    () =>
      new Map(
        view.doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, `${d.name} › ${c.name}`])),
      ),
    [view.doc.domains],
  );
  const words = query.trim().toLowerCase();
  const shown = words
    ? items.filter((i) => `${i.f.name} ${i.m.module}`.toLowerCase().includes(words))
    : items;
  const groups = new Map<string, Item[]>();
  for (const i of shown) groups.set(i.m.module, [...(groups.get(i.m.module) ?? []), i]);
  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const suggestion = (i: Item) =>
    i.f.suggestedCapabilityId && caps.has(i.f.suggestedCapabilityId)
      ? i.f.suggestedCapabilityId
      : null;
  const bringBack = (list: Item[]) =>
    batch.run(list, (i) => ({ featureId: i.f.id, treatment: null, reason: null }), "Brought back");
  const confirm = (list: Item[]) =>
    batch.run(
      list,
      (i) => {
        const c = suggestion(i);
        return c ? { featureId: i.f.id, treatment: null, capabilityId: c } : null;
      },
      "Placed where the new app now does it",
    );
  const pick = (ids: string[], on: boolean) =>
    setPicked((was) => {
      const next = new Set(was);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  const chosen = items.filter((i) => picked.has(i.f.id));
  const suggested = items.filter((i) => suggestion(i)).length;
  return (
    <div className="space-y-2" data-testid="studio-old-set-aside">
      <RecentlyChanged projectId={projectId} batch={batch} />
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by feature or module"
          aria-label="Search these features"
          className="h-7 w-64 text-xs"
        />
        <p className="min-w-0 flex-1 text-2xs text-muted-foreground">
          {kind === "parked"
            ? suggested > 0
              ? `${suggested.toLocaleString()} of these the new app now seems to do, going by its latest read. Confirm to place them; the rest are checked again after each read.`
              : "Checked again after each read of the new app; any it starts to do shows here with where."
            : "Left behind on purpose. Bring one back and it waits to be placed again."}
        </p>
      </div>
      {chosen.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-accent/50 px-3 py-1.5 text-xs">
          <span className="font-medium tabular-nums">{chosen.length} ticked</span>
          {kind === "parked" && chosen.some((i) => suggestion(i)) && (
            <Button
              size="xs"
              disabled={batch.isPending}
              onClick={() => {
                confirm(chosen);
                setPicked(new Set());
              }}
            >
              Confirm suggested
            </Button>
          )}
          <Button
            size="xs"
            variant="outline"
            disabled={batch.isPending}
            onClick={() => {
              bringBack(chosen);
              setPicked(new Set());
            }}
          >
            Bring back
          </Button>
          <button
            type="button"
            onClick={() => setPicked(new Set())}
            className="text-2xs text-muted-foreground hover:text-foreground"
          >
            Clear
          </button>
        </div>
      )}
      {ordered.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          {words ? "Nothing matches that search." : "Nothing here."}
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-clip rounded-lg border border-border bg-card">
          {ordered.map(([module, list]) => (
            <Group
              key={module}
              module={module}
              list={list}
              open={Boolean(words)}
              kind={kind}
              busy={batch.isPending}
              picked={picked}
              onPick={pick}
              suggestion={suggestion}
              caps={caps}
              onConfirm={confirm}
              onBringBack={bringBack}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Group({
  module,
  list,
  open: openAtFirst,
  kind,
  busy,
  picked,
  onPick,
  suggestion,
  caps,
  onConfirm,
  onBringBack,
}: {
  module: string;
  list: Item[];
  open: boolean;
  kind: "parked" | "na";
  busy: boolean;
  picked: Set<string>;
  onPick: (ids: string[], on: boolean) => void;
  suggestion: (i: Item) => string | null;
  caps: Map<string, string>;
  onConfirm: (list: Item[]) => void;
  onBringBack: (list: Item[]) => void;
}) {
  const [open, setOpen] = useState(openAtFirst);
  const [shown, setShown] = useState(PAGE);
  const Arrow = open || openAtFirst ? ChevronDown : ChevronRight;
  const ids = list.map((i) => i.f.id);
  const withGuess = list.filter((i) => suggestion(i)).length;
  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-muted/25 px-4 py-1.5 text-xs">
        <input
          type="checkbox"
          aria-label={`Pick all of ${module}`}
          checked={ids.every((id) => picked.has(id))}
          onChange={(e) => onPick(ids, e.target.checked)}
        />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <Arrow className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium">{module}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {list.length.toLocaleString()}
          </span>
        </button>
        {kind === "parked" && withGuess > 0 && (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => onConfirm(list)}>
            Confirm {withGuess === list.length ? "all" : withGuess.toLocaleString()} suggested
          </Button>
        )}
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => onBringBack(list)}>
          Bring back all
        </Button>
      </div>
      {(open || openAtFirst) && (
        <ul className="divide-y divide-border/60">
          {list.slice(0, shown).map((i) => {
            const guess = suggestion(i);
            return (
              <li
                key={i.f.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 text-xs"
              >
                <input
                  type="checkbox"
                  aria-label={`Pick ${i.f.name}`}
                  checked={picked.has(i.f.id)}
                  onChange={(e) => onPick([i.f.id], e.target.checked)}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{i.f.name}</span>
                  {kind === "na" && i.f.retireReason && (
                    <span className="block truncate text-2xs text-muted-foreground">
                      {i.f.retireReason}
                    </span>
                  )}
                  {guess && (
                    <span className="block truncate text-2xs text-status-done">
                      The new app may now do this: {caps.get(guess)}
                    </span>
                  )}
                </span>
                {guess && (
                  <Button size="xs" disabled={busy} onClick={() => onConfirm([i])}>
                    Confirm
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  title="It waits to be placed again, with the other old features"
                  onClick={() => onBringBack([i])}
                >
                  Bring back
                </Button>
              </li>
            );
          })}
          {list.length > shown && (
            <li>
              <button
                type="button"
                onClick={() => setShown(shown + PAGE)}
                className="w-full px-4 py-1.5 text-left text-2xs text-muted-foreground hover:text-foreground"
              >
                Show {Math.min(PAGE, list.length - shown)} more of {list.length - shown} left
              </button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

/** The last batches of calls on old features, newest first, each one click to take back. */
export function RecentlyChanged({
  projectId,
  batch,
}: {
  projectId: string;
  batch: ReturnType<typeof useBatch>;
}) {
  const recent = distinctRecent(useRecent(projectId));
  // Folded to one line until opened; the newest batch shows on it.
  const [open, setOpen] = useState(false);
  if (recent.length === 0) return null;
  const Arrow = open ? ChevronDown : ChevronRight;
  const shown = recent.slice(0, 5);
  return (
    <section className="rounded-lg border border-border bg-card" aria-label="Recently changed">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(
          "flex w-full min-w-0 items-center gap-1.5 px-4 py-1.5 text-left text-xs",
          open && "border-b border-border",
        )}
      >
        <Arrow className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="font-semibold">Recently changed</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">{shown.length}</span>
        {!open && shown[0] && (
          <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
            · latest: {shown[0].what} ({shown[0].was.length.toLocaleString()}), {time(shown[0].at)}
          </span>
        )}
      </button>
      {open && (
        <ul className="divide-y divide-border/60">
          {shown.map((r) => (
            <li key={`${r.at}-${r.what}`} className="flex items-center gap-3 px-4 py-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">
                  {r.what}: {r.was.length.toLocaleString()}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  · {r.names.join(", ")}
                  {r.was.length > r.names.length ? ", …" : ""}
                </span>
              </span>
              <span className="shrink-0 text-2xs text-muted-foreground">{time(r.at)}</span>
              <Button
                size="xs"
                variant="ghost"
                disabled={batch.isPending}
                onClick={() => batch.undo(r)}
              >
                Undo
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The Old app map with its filters: everything as a map, or the set-aside ones as a list. */
export function OldAppFiltered({ projectId, view }: { projectId: string; view: StudioView }) {
  const [at, setAt] = useState<OldFilter>("all");
  if (view.legacy.inventory.length === 0) return null;
  return (
    <div className="space-y-2">
      <OldFilters view={view} at={at} onPick={setAt} />
      {at === "all" ? (
        <OldAppMap projectId={projectId} view={view} />
      ) : (
        <SetAsideList key={at} projectId={projectId} view={view} kind={at} />
      )}
    </div>
  );
}
