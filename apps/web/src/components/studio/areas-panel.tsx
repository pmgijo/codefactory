import type { StudioArea, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Loader2, Map as MapIcon, Pencil, RefreshCw, Sparkles } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction, useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { AreaEditDialog } from "./area-edit-dialog";
import { type AreaRow, areaBusy, areaRows, isLarge } from "./area-rows";
import { StepMark } from "./step-mark";
import { Bar, Elapsed, Heartbeat, share, stepProgress } from "./work-progress";

/**
 * One area at a time, on the Gap analysis page: the areas of the product (or its apps), each with
 * how much code it is, how its work stands, what differs by type, and the button that takes it
 * through. Only that area's code is read, on both sides.
 */
export function AreasPanel({ projectId, view }: { projectId: string; view: StudioView }) {
  const { outline, areas } = view.doc;
  const [kind, setKind] = useState<StudioArea["kind"]>("area");
  const [editing, setEditing] = useState<string | null>(null);
  const find = useStudioCommand(projectId, (c, id) => c.studio.findAreas(id));
  if (!view.code.real) return null;
  const finding = outline?.status === "running";
  const listed = finding ? stepProgress(outline?.step) : null;
  const rows = areaRows(view, kind);
  const all = areas.filter((a) => a.kind === "area");
  const done = areaRows(view, "area").filter((r) => r.state === "done").length;
  const whole = view.doc.scans.some((s) => s.status === "done" && !s.areaId && !s.focus);
  // One filled button at most: the first area nothing has been done on.
  const next = rows.find((r) => r.state === "todo")?.area.id;
  const edited = areas.find((a) => a.id === editing);
  return (
    <section
      className="overflow-clip rounded-lg border border-border bg-card"
      aria-label="Areas"
      data-testid="studio-areas"
    >
      <header className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2">
        <h3 className="flex-1 text-sm font-semibold sm:flex-none">One area at a time</h3>
        <p className="order-last min-w-0 basis-full text-2xs text-muted-foreground sm:order-none sm:flex-1 sm:basis-0">
          {finding
            ? (outline?.step ?? "Working out the areas")
            : outline?.status === "failed"
              ? (outline.error ?? "The areas couldn't be worked out")
              : areas.length > 0
                ? whole
                  ? "The whole product has been analysed. Look at one area again when it changes: just its changed code is read."
                  : `${done} of ${all.length} analysed. Only that area's code is read, and only what changed since last time.`
                : isLarge(view)
                  ? "This is a large codebase. Split it into the parts of the business it serves, then analyse them one by one."
                  : "Look at one part of the business instead of the whole product."}
        </p>
        {areas.length > 0 && <KindSwitch kind={kind} onChange={setKind} />}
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

function KindSwitch({
  kind,
  onChange,
}: {
  kind: StudioArea["kind"];
  onChange: (kind: StudioArea["kind"]) => void;
}) {
  return (
    <div className="flex gap-0.5 rounded-lg border border-border bg-muted p-0.5" role="tablist">
      {(
        [
          ["area", "Areas", "Parts of the business. An area can run across several apps."],
          ["app", "Apps", "The apps of this repository, each with the areas it holds."],
        ] as const
      ).map(([key, label, title]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={kind === key}
          title={title}
          onClick={() => onChange(key)}
          className={cn(
            "flex h-6 items-center rounded-[5px] px-2.5 text-xs text-muted-foreground hover:text-foreground",
            kind === key &&
              "bg-background font-medium text-foreground shadow-sm ring-1 ring-border",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

function Row({
  projectId,
  row,
  busy,
  next,
  onEdit,
}: {
  projectId: string;
  row: AreaRow;
  busy: boolean;
  next: boolean;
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
      {state === "todo" ? (
        <span className="size-4 shrink-0 rounded-full border border-border" aria-hidden="true" />
      ) : (
        <StepMark n={0} state={state} />
      )}
      <div className="min-w-0 flex-1">
        <p className="font-medium sm:truncate" title={area.summary || undefined}>
          {area.name}
        </p>
        <p className="truncate text-2xs text-muted-foreground">
          {[...size, read].filter(Boolean).join(" · ")}
        </p>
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
        size="icon-xs"
        variant="ghost"
        className="shrink-0 text-muted-foreground"
        aria-label={`Change what ${area.name} covers`}
        title="Change its name or folders"
        disabled={state === "now"}
        onClick={onEdit}
      >
        <Pencil />
      </Button>
      <Button
        size="xs"
        variant={next && !busy ? "default" : "outline"}
        className="shrink-0 sm:w-24"
        disabled={busy || run.isPending}
        title={busy ? "Studio is still working; one at a time" : undefined}
        onClick={() => run.mutate(area.id)}
      >
        {state === "now" ? <Loader2 className="animate-spin" /> : <Sparkles />}
        {state === "now"
          ? "Working…"
          : state === "failed"
            ? "Try again"
            : state === "done"
              ? "Look again"
              : "Analyse"}
      </Button>
    </li>
  );
}
