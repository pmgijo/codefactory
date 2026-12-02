import { ArrowUpDown, ListFilter } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { WorkItem, WorkSource } from "@/lib/work-items";
import { activeFilters, type ColumnView, DEFAULT_VIEW, facetCounts, SORTS } from "@/lib/work-view";

const storageKey = (projectId: string, source: WorkSource) =>
  `codefactory.work.view.${projectId}.${source}`;

/** A column's sort and filters, remembered per project and source in this browser. */
export function useColumnView(projectId: string, source: WorkSource) {
  const [view, setView] = useState<ColumnView>(() => {
    try {
      const raw = localStorage.getItem(storageKey(projectId, source));
      return raw ? { ...DEFAULT_VIEW, ...(JSON.parse(raw) as Partial<ColumnView>) } : DEFAULT_VIEW;
    } catch {
      return DEFAULT_VIEW;
    }
  });
  const update = (next: ColumnView) => {
    setView(next);
    try {
      localStorage.setItem(storageKey(projectId, source), JSON.stringify(next));
    } catch {
      // Private mode: the choice lasts until the page closes.
    }
  };
  return [view, update] as const;
}

/** The column header's Sort and Filter menus. */
export function ColumnViewMenus({
  source,
  items,
  me,
  view,
  onChange,
}: {
  source: WorkSource;
  /** The column's items before its own filters, for the facet values and their counts. */
  items: readonly WorkItem[];
  me: string | null;
  view: ColumnView;
  onChange: (next: ColumnView) => void;
}) {
  const sorts = SORTS[source];
  const sortLabel = sorts.find((s) => s.id === view.sort)?.label ?? sorts[0]?.label;
  const facets = facetCounts(source, items, me);
  const active = activeFilters(view);
  const toggle = (facetId: string, value: string, on: boolean) => {
    const chosen = view.filters[facetId] ?? [];
    const next = on ? [...chosen, value] : chosen.filter((v) => v !== value);
    onChange({ ...view, filters: { ...view.filters, [facetId]: next } });
  };
  return (
    <div className="flex items-center gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="xs" variant="ghost" aria-label={`Sort: ${sortLabel}`}>
            <ArrowUpDown />
            <span className="hidden sm:inline">{sortLabel}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuLabel>Sort by</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={view.sort}
            onValueChange={(sort) => onChange({ ...view, sort })}
          >
            {sorts.map((s) => (
              <DropdownMenuRadioItem key={s.id} value={s.id}>
                {s.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="xs"
            variant={active > 0 ? "secondary" : "ghost"}
            aria-label={active > 0 ? `Filter: ${active} chosen` : "Filter"}
            disabled={facets.length === 0}
          >
            <ListFilter />
            <span className="hidden sm:inline">Filter</span>
            {active > 0 && <span className="tabular-nums">· {active}</span>}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-[60vh] w-60 overflow-y-auto">
          {facets.map(({ facet, values }, i) => (
            <div key={facet.id}>
              {i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel>{facet.label}</DropdownMenuLabel>
              {values.map(({ value, count }) => (
                <DropdownMenuCheckboxItem
                  key={value}
                  checked={(view.filters[facet.id] ?? []).includes(value)}
                  onCheckedChange={(on) => toggle(facet.id, value, on === true)}
                  onSelect={(e) => e.preventDefault()}
                >
                  <span className="truncate">{value}</span>
                  <span className="ml-auto pl-2 text-3xs text-muted-foreground tabular-nums">
                    {count}
                  </span>
                </DropdownMenuCheckboxItem>
              ))}
            </div>
          ))}
          {active > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onChange({ ...view, filters: {} })}>
                Clear filters
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
