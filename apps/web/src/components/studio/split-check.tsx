import type { StudioView } from "@codefactory/contracts";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Old features placed on a capability whose name the code read found shared by different jobs
 * (reconciled as different and renamed apart). They stay where they are, placed by matching or
 * by the person, and are listed here to check, beside the other jobs of that name.
 */

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export interface SplitItem {
  featureId: string;
  feature: string;
  module: string;
  /** Where it sits now, as "area › capability". */
  on: string;
  /** The other jobs that shared the name, as "area › capability". */
  others: string[];
}

/** The unsettled old features on a capability that was told apart from others of its name. */
export function splitToCheck(view: StudioView): SplitItem[] {
  const groups = new Map<string, Set<string>>();
  for (const a of view.doc.codebase?.asIs ?? [])
    for (const c of a.capabilities) {
      if (!c.reconciled || c.reconciled.same) continue;
      const d = view.doc.domains.find((x) => key(x.name) === key(a.name));
      const cap = d?.capabilities.find((x) => key(x.name) === key(c.name));
      if (!cap) continue;
      groups.set(c.reconciled.group, (groups.get(c.reconciled.group) ?? new Set()).add(cap.id));
    }
  const label = new Map(
    view.doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, `${d.name} › ${c.name}`])),
  );
  const groupOf = new Map([...groups.values()].flatMap((ids) => [...ids].map((id) => [id, ids])));
  return view.legacy.inventory.flatMap((m) =>
    m.features.flatMap((f) => {
      const ids = f.capabilityId ? groupOf.get(f.capabilityId) : undefined;
      // Only what no one settled: what the person confirmed or set aside is left be.
      if (!ids || !f.capabilityId || f.treatment !== null) return [];
      return [
        {
          featureId: f.id,
          feature: f.name,
          module: m.module,
          on: label.get(f.capabilityId) ?? f.capabilityId,
          others: [...ids].filter((id) => id !== f.capabilityId).map((id) => label.get(id) ?? id),
        },
      ];
    }),
  );
}

export function SplitCheck({ view }: { view: StudioView }) {
  const [open, setOpen] = useState(false);
  const items = splitToCheck(view);
  if (items.length === 0) return null;
  return (
    <section
      className="rounded-lg border border-border bg-card text-xs"
      data-testid="studio-split-check"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 px-3 py-2 text-left"
      >
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        <span className="font-medium">Check these: {items.length}</span>
        <span className="text-muted-foreground">
          old features on a capability whose name is shared by different jobs in the new app
        </span>
      </button>
      {open && (
        <ul className="space-y-1 border-t border-border px-3 py-2">
          {items.map((i) => (
            <li key={i.featureId}>
              <span className="font-medium">{i.feature}</span>
              <span className="text-muted-foreground">
                {" "}
                ({i.module}) is on {i.on}; the other jobs of that name: {i.others.join("; ")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
