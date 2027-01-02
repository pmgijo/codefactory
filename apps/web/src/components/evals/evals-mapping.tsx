import type { EvalsView, MappingItem, MappingScore } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Loader2, Waypoints } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { evalsKey } from "@/lib/evals";
import { cn } from "@/lib/utils";
import { MappingReview, placeName } from "./evals-mapping-review";
import { Panel, when } from "./evals-parts";

/** Which drafts the review list shows. */
const FILTERS = {
  open: { label: "To review", show: (i: MappingItem) => !i.review },
  high: {
    label: "High confidence",
    show: (i: MappingItem) => !i.review && i.confidence === "high",
  },
  reviewed: { label: "Reviewed", show: (i: MappingItem) => i.review !== null },
  all: { label: "All", show: () => true },
} as const;
type Filter = keyof typeof FILTERS;

/**
 * The feature-to-capability ground truth: the person's calls on where each old feature belongs,
 * apart from the gap ground truth. Matching is scored against the reviewed ones on every view,
 * with no agent asked. Drafts are imported; the person reviews them one by one, or confirms all
 * the drafts a filter shows at once.
 */
export function MappingPanel({ projectId, view }: { projectId: string; view: EvalsView }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<Filter>("open");
  const keep = (v: EvalsView) => queryClient.setQueryData(evalsKey(projectId), v);
  const fail = (error: unknown) =>
    toast.error(error instanceof Error ? error.message : String(error));
  const review = useMutation({
    mutationFn: (req: Parameters<typeof client.studio.reviewMapping>[1]) =>
      client.studio.reviewMapping(projectId, req),
    onSuccess: keep,
    onError: fail,
  });
  const confirm = useMutation({
    mutationFn: (itemIds: string[]) => client.studio.confirmMapping(projectId, { itemIds }),
    onSuccess: keep,
    onError: fail,
  });
  const set = view.mapping;
  const items = set?.items ?? [];
  const reviewed = items.filter((i) => i.review).length;
  const shown = items.filter(FILTERS[filter].show);
  const unconfirmed = shown.filter((i) => !i.review);
  const busy = review.isPending || confirm.isPending;
  return (
    <Panel
      title={
        <span className="flex items-center gap-1.5">
          <Waypoints className="size-3.5" /> Feature to capability
          <span className="font-normal text-muted-foreground">
            {items.length
              ? `· your calls on ${items.length} features, ${reviewed} reviewed`
              : "· where each old feature belongs, matching scored against it"}
          </span>
        </span>
      }
      testId="evals-mapping"
    >
      {!set || items.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">
          No drafts yet. Import drafted capabilities for the old app's features (POST
          /studio/evals/mapping/import), then mark each one right or wrong here.
        </p>
      ) : (
        <>
          <MappingScoreCard score={view.mappingScore} view={view} reviewed={reviewed} />
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-4 py-2">
            {(Object.keys(FILTERS) as Filter[]).map((f) => (
              <Button
                key={f}
                size="xs"
                variant={f === filter ? "secondary" : "ghost"}
                onClick={() => setFilter(f)}
                data-testid={`mapping-filter-${f}`}
              >
                {FILTERS[f].label}
                <span className="ml-1 tabular-nums text-muted-foreground">
                  {items.filter(FILTERS[f].show).length}
                </span>
              </Button>
            ))}
            <span className="flex-1" />
            <Button
              size="xs"
              variant="outline"
              disabled={busy || unconfirmed.length === 0}
              onClick={() => confirm.mutate(unconfirmed.map((i) => i.id))}
              title="Marks every draft this filter shows right, as drafted"
              data-testid="mapping-confirm-shown"
            >
              {confirm.isPending ? <Loader2 className="animate-spin" /> : <CheckCheck />}
              Confirm the {unconfirmed.length} shown
            </Button>
          </div>
          <p className="border-t border-border px-4 py-2 text-2xs text-muted-foreground">
            Imported {when(set.importedAt)}. Only reviewed features are scored.
          </p>
          <MappingReview
            items={shown}
            options={view.mappingOptions}
            busy={busy}
            onReview={(itemId, r) => review.mutate({ itemId, ...r })}
          />
        </>
      )}
    </Panel>
  );
}

function MappingScoreCard({
  score,
  view,
  reviewed,
}: {
  score: MappingScore | null;
  view: EvalsView;
  reviewed: number;
}) {
  const [open, setOpen] = useState(false);
  if (!score || score.total === 0)
    return (
      <p className="px-4 py-3 text-xs text-muted-foreground" data-testid="mapping-score">
        {reviewed === 0
          ? "Review a few drafts below and matching is scored against them."
          : "Not scored yet."}
      </p>
    );
  const cells = [
    { label: "Left out", n: score.leftOut, about: "has a capability, matching gave it none" },
    { label: "Invented", n: score.invented, about: "has none, matching gave it one" },
    { label: "Misplaced", n: score.misplaced, about: "matching put it elsewhere" },
  ];
  return (
    <div className="space-y-2 px-4 py-3" data-testid="mapping-score">
      <p className="text-sm">
        Matching got{" "}
        <strong className="tabular-nums">
          {score.right} of {score.total}
        </strong>{" "}
        right ({Math.round((score.right / score.total) * 100)}%)
      </p>
      <div className="flex flex-wrap gap-2">
        {cells.map((c) => (
          <div
            key={c.label}
            title={c.about}
            className={cn(
              "rounded-md border border-border px-3 py-1.5 text-xs",
              c.n > 0 && "border-status-failed/40",
            )}
          >
            <span className="text-muted-foreground">{c.label} </span>
            <span className={cn("font-medium tabular-nums", c.n > 0 && "text-status-failed")}>
              {c.n}
            </span>
          </div>
        ))}
      </div>
      {score.misses.length > 0 && (
        <>
          <button
            type="button"
            className="text-2xs text-primary hover:underline"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "Hide" : "Show"} the {score.misses.length} it got wrong
          </button>
          {open && (
            <ul className="space-y-1 text-xs">
              {score.misses.map((m) => (
                <li key={m.id} className="leading-snug">
                  {m.feature || m.id}{" "}
                  <span className="text-muted-foreground">
                    (you: {placeName(m.truth, view.mappingOptions)}; matching:{" "}
                    {placeName(m.got, view.mappingOptions)})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
