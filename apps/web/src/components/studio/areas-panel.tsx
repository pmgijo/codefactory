import type { StudioArea, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Loader2, Map as MapIcon, Pencil, RefreshCw, Sparkles } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction, useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { AreaEditDialog } from "./area-edit-dialog";
import { type AreaRow, areaBusy, areaBusyReason, areaRows, isLarge } from "./area-rows";
import { time } from "./source-rows";
import { Bar, Elapsed, Heartbeat, share, stepProgress } from "./work-progress";

/**
 * Check one area, on the Gap analysis page: the parts of the business, each with how much code it
 * is on both sides, how its check stands, what differs by type, and Run this area. Only that
 * area's code is read, on both sides: a quicker way than Run all on a large product.
 */
export function AreasPanel({ projectId, view }: { projectId: string; view: StudioView }) {
  const { outline, areas } = view.doc;
  // Parts of the business; a repository whose areas are only its apps shows those.
  const kind: StudioArea["kind"] = areas.some((a) => a.kind === "area") ? "area" : "app";
  const [editing, setEditing] = useState<string | null>(null);
  const find = useStudioCommand(projectId, (c, id) => c.studio.findAreas(id));
  if (!view.code.real) return null;
  const finding = outline?.status === "running";
  const listed = finding ? stepProgress(outline?.step) : null;
  const rows = areaRows(view, kind);
  const all = areas.filter((a) => a.kind === "area");
  const done = areaRows(view, "area").filter((r) => r.state === "done").length;
  const wholeRun = view.doc.scans.find((s) => s.status === "done" && !s.areaId && !s.focus);
  const whole = Boolean(wholeRun);
  // One filled button at most: the first area nothing has been done on, before any full run.
  const next = whole ? undefined : rows.find((r) => r.state === "todo")?.area.id;
  const busyWhy = areaBusyReason(view);
  const edited = areas.find((a) => a.id === editing);
  return (
    <section
      className="overflow-clip rounded-lg border border-border bg-card"
      aria-label="Areas"
      data-testid="studio-areas"
    >
      <header className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2">
        <h3 className="flex-1 text-sm font-semibold sm:flex-none">Check one area</h3>
        <p className="order-last min-w-0 basis-full text-2xs text-muted-foreground sm:order-none sm:flex-1 sm:basis-0">
          {finding
            ? (outline?.step ?? "Working out the areas")
            : outline?.status === "failed"
              ? (outline.error ?? "The areas couldn't be worked out")
              : areas.length > 0
                ? whole
                  ? "Run all checked every area. Run one again when its code changes: just its changed code is read."
                  : `A quicker way than Run all: reads one part of the business in both apps, compares them and finds its gaps. ${done} of ${all.length} checked.`
                : isLarge(view)
                  ? "This is a large product. Split it into the parts of the business it serves, then check them one by one: quicker than Run all."
                  : "Check one part of the business instead of the whole product."}
        </p>
        <Button
          size="sm"
          variant={areas.length === 0 && isLarge(view) ? "default" : "outline"}
          disabled={finding || find.isPending}
          onClick={find.mutate}
          title="Works the areas out from the folders, pages and endpoints. Areas you changed stay as they are."
        >
          {finding ? (
            <Loader2 className="animate-spin" />
          ) : areas.length ? (
            <RefreshCw />
          ) : (
            <MapIcon />
          )}
          {finding ? "Finding areas…" : areas.length ? "Find again" : "Find the areas"}
        </Button>
      </header>
      {busyWhy && rows.length > 0 && (
        <p
          className="border-t border-border bg-muted/30 px-4 py-1.5 text-2xs text-muted-foreground"
          data-testid="studio-areas-busy"
        >
          {busyWhy}
        </p>
      )}
      {finding && outline && (
        <div className="space-y-1.5 border-t border-border px-4 py-2">
          <Bar at={listed && share(listed)} label="Areas being found" />
          <Heartbeat updatedAt={view.doc.updatedAt} />
        </div>
      )}
      {rows.length > 0 && (
        <ul className="divide-y divide-border/60 border-t border-border">
          {rows.map((r) => (
            <Row
              key={r.area.id}
              projectId={projectId}
              row={r}
              busy={areaBusy(view) || finding}
              next={r.area.id === next}
              wholeAt={wholeRun?.finishedAt ?? null}
              onEdit={() => setEditing(r.area.id)}
            />
          ))}
        </ul>
      )}
      {areas.length > 0 && rows.length === 0 && (
        <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
          This repository is a single app, so there is nothing to split it by.
        </p>
      )}
      {edited && (
        <AreaEditDialog
          key={edited.id}
          projectId={projectId}
          view={view}
          area={edited}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

/** How an area's check stands, in words, so the mark never reads as a box to tick. */
function AreaState({ state, at }: { state: AreaRow["state"]; at: string | null }) {
  const look =
    state === "now"
      ? ["Checking", "text-primary"]
      : state === "failed"
        ? ["Stopped", "text-status-failed"]
        : state === "done" || at
          ? ["Checked", "text-status-done"]
          : ["Not checked", "text-muted-foreground"];
  return (
    <span className="w-20 shrink-0 text-2xs leading-tight" data-testid="studio-area-state">
      <span className={cn("block font-medium", look[1])}>{look[0]}</span>
      {at && state !== "now" && <span className="block text-muted-foreground">{time(at)}</span>}
    </span>
  );
}

const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

function Row({
  projectId,
  row,
  busy,
  next,
  wholeAt,
  onEdit,
}: {
  projectId: string;
  row: AreaRow;
  busy: boolean;
  next: boolean;
  /** When Run all last finished, which checked every area. */
  wholeAt: string | null;
  onEdit: () => void;
}) {
  const { area, work, state } = row;
  const run = useStudioAction(projectId, (c, id, areaId: string) =>
    c.studio.analyseArea(id, areaId),
  );
  const size = [
    row.olderFiles > 0 ? `${plural(row.olderFiles, "file")} in the old app` : "",
    row.olderFiles > 0 ? `${row.files.toLocaleString()} in the new app` : plural(row.files, "file"),
    area.live.length > 0 ? `${plural(area.live.length, "thing")} people do today` : "",
  ].filter(Boolean);
  const read =
    work && work.files > 0
      ? `Read ${plural(work.files, "file")}${work.kept ? `, ${work.kept.toLocaleString()} unchanged` : ""}`
      : "";
  return (
    <li className="flex items-center gap-3 px-4 py-2 text-xs" data-testid="studio-area-row">
      <AreaState state={state} at={work?.finishedAt ?? (state === "todo" ? wholeAt : null)} />
      <div className="min-w-0 flex-1">
        <p className="font-medium sm:truncate" title={area.summary || undefined}>
          {area.name}
        </p>
        <p className="truncate text-2xs text-muted-foreground">
          {[...size, read].filter(Boolean).join(" · ")}
        </p>
        {(work?.skipped.length ?? 0) > 0 && (
          <p
            className="truncate text-2xs text-status-waiting"
            title={work?.skipped.join("\n")}
            data-testid="studio-area-skipped"
          >
            {plural(work?.skipped.length ?? 0, "file")} skipped: no longer on disk (point here to
            see which)
          </p>
        )}
        {row.line && <p className="truncate text-2xs sm:hidden">{row.line}</p>}
      </div>
      <div className="hidden min-w-0 max-w-[45%] text-right text-2xs text-muted-foreground sm:block">
        {row.waits && state === "done" ? (
          <Link
            to="/projects/$projectId/studio"
            params={{ projectId }}
            search={{ page: "review" }}
            className="font-medium text-status-waiting hover:underline"
          >
            {row.line}
          </Link>
        ) : (
          <p
            className={cn("truncate", state === "failed" && "text-status-failed")}
            title={row.line}
          >
            {row.line}
            {state === "now" && work && (
              <>
                {" · "}
                <Elapsed since={work.startedAt} />
              </>
            )}
          </p>
        )}
        {row.differences.length > 0 && (
          <p className="truncate" title="Where the new app does something else, or nothing">
            Differs: {row.differences.map((d) => `${d.count} ${d.label}`).join(", ")}
          </p>
        )}
      </div>
      <Button
        size="xs"
        variant="ghost"
        className="shrink-0 text-muted-foreground"
        aria-label={`Change what ${area.name} covers`}
        title="Change its name or folders"
        disabled={state === "now"}
        onClick={onEdit}
      >
        <Pencil />
        Edit
      </Button>
      <Button
        size="xs"
        variant={next && !busy ? "default" : "outline"}
        className="shrink-0 sm:w-28"
        disabled={busy || run.isPending}
        title={busy ? "Studio is busy; see the line above the list" : undefined}
        onClick={() => run.mutate(area.id)}
      >
        {state === "now" ? <Loader2 className="animate-spin" /> : <Sparkles />}
        {state === "now" ? "Checking…" : "Run this area"}
      </Button>
    </li>
  );
}
