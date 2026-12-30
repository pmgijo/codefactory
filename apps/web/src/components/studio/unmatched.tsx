import type { StudioLegacyFeature, StudioView } from "@codefactory/contracts";
import { inFocus } from "@codefactory/contracts";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { type Item, useBatch } from "./feature-batch";
import { RecentlyChanged } from "./old-app-parked";
import { UnclearRow } from "./parity-steps";

/**
 * The old features matching couldn't place for sure, by module: each module settled in one go
 * (confirm its best guesses, or mark it not applicable), or row by row, or by ticking rows; one
 * Undo takes back a whole batch. Only what is in the project's focus is asked about.
 */

const PAGE = 20;

/** How many in-focus old features matching couldn't place, which wait for the person. */
export function needsHome(view: StudioView): number {
  const onMap = new Set(view.doc.domains.flatMap((d) => d.capabilities.map((c) => c.id)));
  return view.legacy.inventory.reduce(
    (n, m) =>
      n +
      m.features.filter(
        (f) =>
          f.treatment === null &&
          !(f.capabilityId && onMap.has(f.capabilityId)) &&
          inFocus(f.scope, view.doc.focus),
      ).length,
    0,
  );
}

export function Unmatched({ projectId, view }: { projectId: string; view: StudioView }) {
  const caps = useMemo(
    () =>
      view.doc.domains.flatMap((d) =>
        d.capabilities.map((c) => ({ id: c.id, label: `${d.name} › ${c.name}` })),
      ),
    [view.doc.domains],
  );
  const onMap = useMemo(() => new Set(caps.map((c) => c.id)), [caps]);
  const label = useMemo(() => new Map(caps.map((c) => [c.id, c.label])), [caps]);
  const byName = useMemo(
    () =>
      new Map(
        view.doc.domains.flatMap((d) =>
          d.capabilities.map((c) => [c.name.trim().toLowerCase(), c.id] as const),
        ),
      ),
    [view.doc.domains],
  );
  const groups = useMemo(() => {
    const out: { module: string; items: Item[] }[] = [];
    for (const m of view.legacy.inventory) {
      const items = m.features
        .filter((f) => f.treatment === null && !(f.capabilityId && onMap.has(f.capabilityId)))
        // What is outside the project's focus waits until the focus takes it in.
        .filter((f) => inFocus(f.scope, view.doc.focus))
        .map((f) => ({ m, f }));
      if (items.length > 0) out.push({ module: m.module, items });
    }
    return out.sort((a, b) => b.items.length - a.items.length);
  }, [view.legacy.inventory, view.doc.focus, onMap]);
  const batch = useBatch(projectId);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  if (total === 0) return <RecentlyChanged projectId={projectId} batch={batch} />;
  // The best guess, on the map as it is now: the suggestion saved by matching when it's still
  // there, or else the capability the read named, by name (a gap analysis can rebuild the map).
  const guessOf = (f: StudioLegacyFeature) =>
    f.suggestedCapabilityId && onMap.has(f.suggestedCapabilityId)
      ? f.suggestedCapabilityId
      : (byName.get(f.capabilityName.trim().toLowerCase()) ?? "");
  // Each row's best guess as it shows: a capability, or "not in the new app yet" when matching
  // found none, which parks it as work to carry over, exactly as the row's own Confirm does.
  const confirmGuesses = (items: Item[]) => {
    const placed = items.filter((i) => guessOf(i.f)).length;
    const parked = items.length - placed;
    batch.run(
      items,
      (i) =>
        guessOf(i.f)
          ? { featureId: i.f.id, capabilityId: guessOf(i.f) }
          : { featureId: i.f.id, treatment: "carry", capabilityId: null },
      [
        placed ? `Placed ${placed.toLocaleString()}` : "",
        parked ? `${parked.toLocaleString()} parked as not in the new app yet` : "",
      ]
        .filter(Boolean)
        .join(", ") || "Confirmed",
    );
  };
  const notApplicable = (items: Item[]) =>
    batch.run(items, (i) => ({ featureId: i.f.id, treatment: "retire" }), "Marked not applicable");
  const notYet = (items: Item[]) =>
    batch.run(
      items,
      (i) => ({ featureId: i.f.id, treatment: "carry", capabilityId: null }),
      "Parked as not in the new app yet",
    );
  const all = groups.flatMap((g) => g.items);
  const chosen = all.filter((i) => picked.has(i.f.id));
  const done = () => setPicked(new Set());
  return (
    <>
      <RecentlyChanged projectId={projectId} batch={batch} />
      <section
        className="overflow-clip rounded-lg border border-border bg-card"
        data-testid="studio-legacy-unclear"
      >
        <div className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-muted/70 px-4 py-1.5">
          <span className="size-2 shrink-0 rounded-full bg-primary" />
          <span className="text-xs font-semibold">
            {total.toLocaleString()} old {total === 1 ? "feature needs" : "features need"} a home
          </span>
          <span className="min-w-0 flex-1 text-2xs text-muted-foreground">
            Matching couldn't place these for sure. Settle a whole module at once, tick a few, or go
            row by row. Each batch can be undone.
          </span>
        </div>
        {chosen.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-accent/40 px-4 py-1.5 text-xs">
            <span className="font-medium tabular-nums">{chosen.length} ticked</span>
            <Button
              size="xs"
              disabled={batch.isPending}
              title="Each one goes where its row's best guess says; one with no capability guessed is parked as not in the new app yet"
              onClick={() => {
                confirmGuesses(chosen);
                done();
              }}
            >
              Confirm {chosen.length.toLocaleString()} best{" "}
              {chosen.length === 1 ? "guess" : "guesses"}
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={batch.isPending}
              onClick={() => {
                notYet(chosen);
                done();
              }}
            >
              Not in the new app yet
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={batch.isPending}
              onClick={() => {
                notApplicable(chosen);
                done();
              }}
            >
              Not applicable
            </Button>
            <button
              type="button"
              onClick={done}
              className="text-2xs text-muted-foreground hover:text-foreground"
            >
              Clear
            </button>
          </div>
        )}
        <ul className="divide-y divide-border">
          {groups.map((g) => (
            <ModuleGroup
              key={g.module}
              module={g.module}
              items={g.items}
              guesses={g.items.filter((i) => guessOf(i.f)).length}
              busy={batch.isPending}
              picked={picked}
              onPick={(ids, on) =>
                setPicked((was) => {
                  const next = new Set(was);
                  for (const id of ids) on ? next.add(id) : next.delete(id);
                  return next;
                })
              }
              onConfirmAll={() => confirmGuesses(g.items)}
              onNotApplicableAll={() => notApplicable(g.items)}
              row={(i) => (
                <UnclearRow
                  key={i.f.id}
                  name={i.f.name}
                  module={i.m.module}
                  guess={guessOf(i.f)}
                  guessLabel={guessOf(i.f) ? label.get(guessOf(i.f)) : undefined}
                  caps={caps}
                  busy={batch.isPending}
                  picked={picked.has(i.f.id)}
                  onPick={(on) =>
                    setPicked((was) => {
                      const next = new Set(was);
                      on ? next.add(i.f.id) : next.delete(i.f.id);
                      return next;
                    })
                  }
                  onConfirm={(capabilityId) =>
                    batch.run(
                      [i],
                      () =>
                        capabilityId
                          ? { featureId: i.f.id, capabilityId }
                          : { featureId: i.f.id, treatment: "carry", capabilityId: null },
                      capabilityId ? "Placed" : "Parked as not in the new app yet",
                    )
                  }
                  onRetire={() => notApplicable([i])}
                />
              )}
            />
          ))}
        </ul>
      </section>
    </>
  );
}

function ModuleGroup({
  module,
  items,
  guesses,
  busy,
  picked,
  onPick,
  onConfirmAll,
  onNotApplicableAll,
  row,
}: {
  module: string;
  items: Item[];
  guesses: number;
  busy: boolean;
  picked: Set<string>;
  onPick: (ids: string[], on: boolean) => void;
  onConfirmAll: () => void;
  onNotApplicableAll: () => void;
  row: (i: Item) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const Arrow = open ? ChevronDown : ChevronRight;
  const ids = items.map((i) => i.f.id);
  const allPicked = ids.every((id) => picked.has(id));
  return (
    <li data-testid="studio-unclear-module">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-muted/25 px-4 py-1.5 text-xs">
        <input
          type="checkbox"
          aria-label={`Pick all of ${module}`}
          checked={allPicked}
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
            {items.length.toLocaleString()}
            {guesses < items.length
              ? ` · ${guesses.toLocaleString()} guessed to a capability, ${(items.length - guesses).toLocaleString()} not in the new app yet`
              : ""}
          </span>
        </button>
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          title="Each goes where its row's best guess says; none guessed means parked as not in the new app yet"
          onClick={onConfirmAll}
        >
          Confirm all best guesses
        </Button>
        <Button size="xs" variant="ghost" disabled={busy} onClick={onNotApplicableAll}>
          Mark all not applicable
        </Button>
      </div>
      {open && (
        <ul className="divide-y divide-border/60">
          {items.slice(0, shown).map(row)}
          {items.length > shown && (
            <li>
              <button
                type="button"
                onClick={() => setShown(shown + PAGE)}
                className="w-full px-4 py-1.5 text-left text-2xs text-muted-foreground hover:text-foreground"
              >
                Show {Math.min(PAGE, items.length - shown)} more of {items.length - shown} left
              </button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}
