import { STUDIO_CODE_SOURCE, type StudioDoc, type StudioView } from "@codefactory/contracts";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Capabilities the map took from an earlier code read that no entry of the latest read names
 * (an old name no entry carries, taken over by none). They are never deleted: a person decides.
 */

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export function noLongerInRead(doc: StudioDoc): { id: string; label: string }[] {
  const asIs = doc.codebase?.asIs ?? [];
  if (asIs.length === 0) return [];
  const code = new Set(
    doc.evidence.filter((e) => e.sourceId === STUDIO_CODE_SOURCE).map((e) => e.id),
  );
  const here = new Set(
    asIs.flatMap((a) => a.capabilities.map((c) => `${key(a.name)}|${key(c.name)}`)),
  );
  const sameJob = new Set(
    asIs.flatMap((a) => a.capabilities.filter((c) => c.reconciled?.same).map((c) => key(c.name))),
  );
  const inherited = new Set(
    asIs.flatMap((a) => a.capabilities.flatMap((c) => c.inherits?.mapCapabilityId ?? [])),
  );
  return doc.domains.flatMap((d) =>
    d.capabilities
      .filter(
        (c) =>
          // From a code read: it carries code evidence.
          c.evidence.some((e) => code.has(e)) &&
          !here.has(`${key(d.name)}|${key(c.name)}`) &&
          !sameJob.has(key(c.name)) &&
          !inherited.has(c.id),
      )
      .map((c) => ({ id: c.id, label: `${d.name} › ${c.name}` })),
  );
}

export function NoLongerRead({ view }: { view: StudioView }) {
  const [open, setOpen] = useState(false);
  const items = noLongerInRead(view.doc);
  if (items.length === 0) return null;
  return (
    <section
      className="mx-5 mt-3 rounded-lg border border-border bg-card text-xs"
      data-testid="studio-no-longer-read"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 px-3 py-2 text-left"
      >
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        <span className="font-medium">{items.length} no longer in the code read</span>
        <span className="text-muted-foreground">
          on the map from an earlier read; kept until you decide what to do with them
        </span>
      </button>
      {open && (
        <ul className="space-y-0.5 border-t border-border px-3 py-2">
          {items.map((i) => (
            <li key={i.id}>{i.label}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
