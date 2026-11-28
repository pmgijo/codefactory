import { type ContextDoc, contextFreshness } from "@codefactory/contracts";
import { AlertTriangle, Pin, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { SectionLabel } from "@/components/common/bits";
import { Input } from "@/components/ui/input";
import { groupByArea, matchesSearch } from "@/lib/context";
import { cn } from "@/lib/utils";

/** How a document is sent, in a few words. */
export const INJECT_LABEL: Record<ContextDoc["meta"]["inject"], string> = {
  match: "When its keywords match",
  always: "In every brief",
  manual: "Only when an agent asks",
};

function DocRow({
  doc,
  selected,
  onSelect,
}: {
  doc: ContextDoc;
  selected: boolean;
  onSelect: () => void;
}) {
  const overdue = contextFreshness(doc.meta, new Date()) === "overdue";
  const name = doc.slug.slice(doc.dir.split("/")[0]?.length ? doc.slug.indexOf("/") + 1 : 0);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected}
      data-testid="context-doc-row"
      className={cn(
        "flex w-full min-w-0 flex-col gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-accent/40",
        selected && "bg-accent text-foreground",
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate text-[13px] font-medium">{doc.meta.title}</span>
        {doc.meta.inject === "always" && (
          <Pin className="size-3 shrink-0 text-primary" aria-label="In every brief" />
        )}
        {overdue && (
          <AlertTriangle
            className="size-3 shrink-0 text-status-waiting"
            aria-label="Review overdue"
          />
        )}
      </span>
      <span className="truncate font-mono text-3xs text-muted-foreground">{name}</span>
    </button>
  );
}

/** The library's documents by top-level folder, with a search over titles, slugs and terms. */
export function ContextDocList({
  docs,
  selected,
  onSelect,
}: {
  docs: ContextDoc[];
  selected: string | null;
  onSelect: (slug: string) => void;
}) {
  const [search, setSearch] = useState("");
  const groups = useMemo(
    () => groupByArea(docs.filter((d) => matchesSearch(d, search))),
    [docs, search],
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative border-b border-border p-2">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search documents"
          aria-label="Search documents"
          className="pl-7"
        />
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2 scroll-thin">
        {groups.length === 0 && (
          <p className="px-2 py-4 text-center text-2xs text-muted-foreground">
            No document matches.
          </p>
        )}
        {groups.map((g) => (
          <section key={g.area} aria-label={g.area || "Top level"}>
            <SectionLabel className="mb-1 flex items-center px-2">
              {g.area || "Top level"}
              <span className="ml-auto tabular-nums">{g.docs.length}</span>
            </SectionLabel>
            {g.docs.map((d) => (
              <DocRow
                key={d.slug}
                doc={d}
                selected={selected === d.slug}
                onSelect={() => onSelect(d.slug)}
              />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
