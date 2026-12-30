import type { StudioLegacyFeature, StudioLegacyModule, StudioView } from "@codefactory/contracts";
import { Ban, CircleDashed, LayoutGrid } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { OldAppMap } from "./old-app-map";
import { StatChips } from "./stat-chips";

/**
 * The old features set aside, found again: those parked as not in the new app yet (with any the
 * new app now seems to do, from the matching after each new read, one click to confirm), and those
 * marked not applicable, each one click to bring back.
 */

export type OldFilter = "all" | "parked" | "na";
type Item = { f: StudioLegacyFeature; m: StudioLegacyModule };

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
  const { parked, na } = setAside(view);
  const items = kind === "parked" ? parked : na;
  const [shown, setShown] = useState(PAGE);
  const caps = new Map(
    view.doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, `${d.name} › ${c.name}`])),
  );
  const set = useStudioAction(
    projectId,
    (c, id, req: { featureId: string; capabilityId?: string; back?: boolean }) =>
      c.studio.updateLegacyFeature(id, req.featureId, {
        ...(req.capabilityId ? { capabilityId: req.capabilityId } : {}),
        ...(req.back ? { treatment: null, reason: null } : {}),
      }),
  );
  const covered = kind === "parked" ? parked.filter((i) => i.f.suggestedCapabilityId).length : 0;
  if (items.length === 0)
    return <p className="py-6 text-center text-xs text-muted-foreground">Nothing here.</p>;
  return (
    <div className="space-y-1.5" data-testid="studio-old-set-aside">
      <p className="text-2xs text-muted-foreground">
        {kind === "parked"
          ? covered > 0
            ? `${covered} of these the new app now seems to do, going by its latest read. Confirm to place them; the rest are checked again after each read.`
            : "Checked again after each read of the new app; any it starts to do shows here with where."
          : "Left behind on purpose. Bring one back and it waits to be placed again."}
      </p>
      <ul className="divide-y divide-border/60 overflow-clip rounded-lg border border-border bg-card">
        {items.slice(0, shown).map(({ f, m }) => {
          const guess = f.suggestedCapabilityId ? caps.get(f.suggestedCapabilityId) : undefined;
          return (
            <li
              key={`${m.module}:${f.id}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{f.name}</span>
                <span className="block truncate text-2xs text-muted-foreground">
                  {m.module}
                  {kind === "na" && f.retireReason ? ` · ${f.retireReason}` : ""}
                  {guess ? (
                    <span className="text-status-done">
                      {" "}
                      · The new app may now do this: {guess}
                    </span>
                  ) : null}
                </span>
              </span>
              {guess && f.suggestedCapabilityId && (
                <Button
                  size="xs"
                  disabled={set.isPending}
                  onClick={() =>
                    set.mutate({
                      featureId: f.id,
                      capabilityId: f.suggestedCapabilityId ?? undefined,
                    })
                  }
                >
                  Confirm
                </Button>
              )}
              <Button
                size="xs"
                variant="ghost"
                disabled={set.isPending}
                title="It waits to be placed again, with the other old features"
                onClick={() => set.mutate({ featureId: f.id, back: true })}
              >
                Bring back
              </Button>
            </li>
          );
        })}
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
    </div>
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
