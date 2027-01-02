import { focusKey, type StudioLegacyFeature, type StudioView } from "@codefactory/contracts";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";

/**
 * Old features the agents' home check set aside as outside the project's focus. They aren't
 * retired: they wait here while this focus holds, come back by themselves when it changes, and
 * any can be brought back now.
 */

/** What the home check found for a feature, in a few words for its row. */
export function evidenceOf(f: StudioLegacyFeature): string | undefined {
  const h = f.homeCheck;
  if (h?.fit !== "in") return undefined;
  if (h.files.length > 0) return `Found in: ${h.files.join(", ")}`;
  return h.capabilityId
    ? h.reason || undefined
    : `Agents found no match in the new app${h.reason ? `: ${h.reason}` : ""}`;
}

export function outside(view: StudioView) {
  const fk = focusKey(view.doc.focus);
  if (!fk) return [];
  return view.legacy.inventory.flatMap((m) =>
    m.features
      .filter(
        (f) =>
          f.treatment === null &&
          f.homeCheck?.fit === "out" &&
          !f.homeCheck.keep &&
          f.homeCheck.focusKey === fk,
      )
      .map((f) => ({ m, f })),
  );
}

export function OutsideFocus({ projectId, view }: { projectId: string; view: StudioView }) {
  const items = useMemo(() => outside(view), [view]);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(30);
  const keep = useStudioAction(projectId, (c, id, ids: string[]) => c.studio.keepInFocus(id, ids));
  if (items.length === 0) return null;
  const Arrow = open ? ChevronDown : ChevronRight;
  return (
    <section className="rounded-lg border border-border bg-card" data-testid="studio-outside-focus">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-4 py-1.5 text-left text-xs"
      >
        <Arrow className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="font-semibold">{items.length.toLocaleString()} outside this focus</span>
        <span className="min-w-0 truncate text-2xs text-muted-foreground">
          The agents judged these serve other products or journeys. They're not asked about or
          planned while this focus holds, and come back if it changes.
        </span>
      </button>
      {open && (
        <ul className="divide-y divide-border/60 border-t border-border">
          {items.slice(0, shown).map(({ m, f }) => (
            <li key={f.id} className="flex items-center gap-3 px-4 py-1.5 text-xs">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{f.name}</span>
                <span className="block truncate text-2xs text-muted-foreground">
                  {m.module}
                  {f.homeCheck?.reason ? ` · ${f.homeCheck.reason}` : ""}
                </span>
              </span>
              <Button
                size="xs"
                variant="ghost"
                disabled={keep.isPending}
                onClick={() => keep.mutate([f.id])}
              >
                Bring into focus
              </Button>
            </li>
          ))}
          {items.length > shown && (
            <li>
              <button
                type="button"
                onClick={() => setShown(shown + 30)}
                className="w-full px-4 py-1.5 text-left text-2xs text-muted-foreground hover:text-foreground"
              >
                Show {Math.min(30, items.length - shown)} more of {items.length - shown} left
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
