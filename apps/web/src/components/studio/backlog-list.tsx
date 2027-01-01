import type { DecideStudioStoriesRequest, StudioView } from "@codefactory/contracts";
import { ChevronRight } from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useStudioAction } from "@/lib/studio";
import { type StoryRow, type StoryStage, storyMatches, storyRows } from "@/lib/studio-backlog";
import { cn } from "@/lib/utils";
import { DecideButton } from "./decide-buttons";
import { StageChip, StoryDetail, sourceLabel } from "./story-detail";

/** The list's filters: by stage, in the order a review goes. */
export const LIST_FILTERS = [
  { key: "all", label: "All", stages: null },
  { key: "decide", label: "To decide", stages: ["proposed"] },
  { key: "accepted", label: "Accepted", stages: ["accepted"] },
  { key: "factory", label: "In factory", stages: ["in_factory", "pr_open"] },
  { key: "merged", label: "Merged", stages: ["merged"] },
  { key: "rejected", label: "Rejected", stages: ["rejected", "closed"] },
] as const satisfies readonly { key: string; label: string; stages: StoryStage[] | null }[];
export type ListFilter = (typeof LIST_FILTERS)[number]["key"];

const matches = (row: StoryRow, filter: ListFilter, query: string) => {
  const f = LIST_FILTERS.find((x) => x.key === filter);
  if (f?.stages && !(f.stages as readonly StoryStage[]).includes(row.stage)) return false;
  return storyMatches(row, query);
};

/**
 * The backlog as a list, where you review: filter by stage, search, open a story to edit it,
 * select several and accept or reject them. `actions` adds buttons for the selection (the
 * hand-off).
 */
export function BacklogList({
  projectId,
  view,
  actions,
  capabilityId,
}: {
  projectId: string;
  view: StudioView;
  actions?: (selected: StoryRow[], clear: () => void) => ReactNode;
  /** Only this capability's work, as opened from a box on Plan's map. */
  capabilityId?: string;
}) {
  const rows = useMemo(
    () =>
      storyRows(view.doc, view.progress).filter(
        (r) => !capabilityId || r.capability.id === capabilityId,
      ),
    [view, capabilityId],
  );
  // What waits for a yes first, when anything does; otherwise everything, so accepted work shows.
  const [filter, setFilter] = useState<ListFilter>(
    !capabilityId && rows.some((r) => r.stage === "proposed") ? "decide" : "all",
  );
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const decide = useStudioAction(projectId, (c, id, req: DecideStudioStoriesRequest) =>
    c.studio.decideStories(id, req),
  );
  const shown = rows.filter((r) => matches(r, filter, query.trim()));
  const selected = rows.filter((r) => picked.has(r.story.id));
  const clear = () => setPicked(new Set());
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const decidable = selected.filter((r) => r.story.status !== "handed");
  const allShown = shown.length > 0 && shown.every((r) => picked.has(r.story.id));
  const count = (key: ListFilter) => rows.filter((r) => matches(r, key, query.trim())).length;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b border-border px-5 py-1.5">
        {LIST_FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={filter === f.key}
            onClick={() => {
              setFilter(f.key);
              clear();
            }}
            className={cn(
              "flex h-6 items-center gap-1.5 rounded-[5px] px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground",
              filter === f.key && "bg-accent font-medium text-foreground",
            )}
          >
            {f.label}
            <span className="text-2xs text-muted-foreground tabular-nums">{count(f.key)}</span>
          </button>
        ))}
        {query.trim() && (
          <span className="ml-auto text-2xs text-muted-foreground tabular-nums" role="status">
            {shown.length} {shown.length === 1 ? "story matches" : "stories match"}
          </span>
        )}
        <Input
          aria-label="Search stories"
          placeholder="Search, such as LMI"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={cn("h-6 w-48 text-xs", !query.trim() && "ml-auto")}
        />
      </div>
      {selected.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-1.5 border-b border-border bg-accent/40 px-5 py-1.5"
          data-testid="studio-selection"
        >
          <span className="text-xs font-medium">{selected.length} selected</span>
          <DecideButton
            kind="reject"
            size="sm"
            disabled={decidable.length === 0 || decide.isPending}
            onClick={() =>
              decide.mutate(
                { storyIds: decidable.map((r) => r.story.id), status: "rejected" },
                { onSuccess: clear },
              )
            }
          />
          <DecideButton
            kind="accept"
            size="sm"
            disabled={decidable.length === 0 || decide.isPending}
            onClick={() =>
              decide.mutate(
                { storyIds: decidable.map((r) => r.story.id), status: "accepted" },
                { onSuccess: clear },
              )
            }
          />
          {actions?.(selected, clear)}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={clear}>
            Clear
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto scroll-thin">
        <table className="w-full table-fixed text-xs" data-testid="studio-list">
          <thead className="sticky top-0 z-10 bg-background">
            <tr className="border-b border-border text-left text-2xs text-muted-foreground">
              <th className="w-10 py-1.5 pl-5 font-normal">
                <input
                  type="checkbox"
                  aria-label="Select all shown"
                  checked={allShown}
                  onChange={() =>
                    setPicked(allShown ? new Set() : new Set(shown.map((r) => r.story.id)))
                  }
                  className="accent-[var(--primary)]"
                />
              </th>
              <th className="w-[33%] py-1.5 font-normal">Story</th>
              <th className="w-[31%] py-1.5 font-normal">Capability › epic</th>
              <th className="py-1.5 font-normal">Source</th>
              <th className="w-16 py-1.5 text-right font-normal">Criteria</th>
              <th className="w-28 py-1.5 pr-5 pl-3 font-normal">Status</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const isOpen = open === r.story.id;
              return (
                <Fragment key={r.story.id}>
                  <tr
                    className={cn(
                      "h-9 border-b border-border hover:bg-accent/40",
                      picked.has(r.story.id) && "bg-accent/30",
                    )}
                  >
                    <td className="pl-5">
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.story.title}`}
                        checked={picked.has(r.story.id)}
                        onChange={() => toggle(r.story.id)}
                        className="accent-[var(--primary)]"
                      />
                    </td>
                    <td className="max-w-0 py-1 pr-4">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpen(isOpen ? null : r.story.id)}
                        className="flex w-full min-w-0 items-center gap-1.5 text-left"
                      >
                        <ChevronRight
                          className={cn(
                            "size-3 shrink-0 text-muted-foreground transition-transform",
                            isOpen && "rotate-90",
                          )}
                        />
                        <span className="truncate">{r.story.title}</span>
                        {r.story.kind === "bug" && (
                          <span className="shrink-0 rounded bg-status-failed/10 px-1.5 text-3xs font-medium text-status-failed">
                            Bug
                          </span>
                        )}
                      </button>
                    </td>
                    <td className="max-w-0 truncate py-1 pr-3 text-xs text-muted-foreground">
                      {r.capability.name} › {r.epic.title}
                    </td>
                    <td className="max-w-0 truncate py-1 pr-3 text-xs text-muted-foreground">
                      {sourceLabel(r.epic)}
                    </td>
                    <td className="py-1 text-right text-xs text-muted-foreground tabular-nums">
                      {r.story.acceptanceCriteria.length}
                    </td>
                    <td className="py-1 pr-5 pl-3">
                      <StageChip stage={r.stage} />
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-border bg-panel">
                      <td />
                      <td colSpan={5} className="py-3 pr-5">
                        <div className="max-w-2xl">
                          <StoryDetail
                            projectId={projectId}
                            epic={r.epic}
                            story={r.story}
                            progress={view.progress[r.story.id]}
                          />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 && (
          <p className="px-5 py-6 text-xs text-muted-foreground">
            {rows.length === 0
              ? "No stories yet. Accepting gaps in Decisions adds their stories here; the heatmap also shows what the code already does."
              : query.trim()
                ? `No story matches "${query.trim()}" here.`
                : "No stories here."}
          </p>
        )}
      </div>
    </div>
  );
}
