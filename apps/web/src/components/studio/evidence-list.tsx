import type {
  StudioEvidence,
  StudioEvidenceRead,
  StudioSource,
  StudioView,
} from "@codefactory/contracts";
import { EyeOff, Loader2, RotateCcw, RotateCw, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";

/**
 * One source's findings, in the side panel that opens from its row: each a plain sentence with
 * its kind, where in the source it came from, and the capability it is about. A finding can be
 * dismissed: Plan leaves it out, and it waits under Dismissed to restore. The findings the code
 * read writes are not listed anywhere: the New app tab shows the same features, and Plan still
 * uses them as before.
 */

const KIND: Record<StudioEvidence["kind"], string> = {
  requirement: "Requirement",
  rule: "Rule",
  pain: "Pain point",
  goal: "Goal",
  fact: "Fact",
  code: "In the code",
};

/** A source's reading status, in a few words. */
export function evidenceStatus(read: StudioEvidenceRead | null): string {
  if (!read) return "Waiting to be read";
  if (read.status === "reading") return "Reading…";
  if (read.status === "failed") return "Couldn't be read";
  return `${read.count} ${read.count === 1 ? "finding" : "findings"}`;
}

/** The findings synthesis uses: everything not dismissed. */
export function liveFindings(view: StudioView): StudioEvidence[] {
  const dismissed = new Set(view.doc.dismissed);
  return view.doc.evidence.filter((e) => !dismissed.has(e.id));
}

const SWITCH =
  "flex h-[24px] items-center rounded-[5px] px-2 text-xs text-muted-foreground hover:text-foreground";

export function SourceFindings({
  projectId,
  view,
  source,
  onClose,
}: {
  projectId: string;
  view: StudioView;
  source: StudioSource;
  onClose: () => void;
}) {
  const { doc } = view;
  const [showDismissed, setShowDismissed] = useState(false);
  const again = useStudioAction(projectId, (c, id, s: string) => c.studio.readEvidence(id, s));
  const dismiss = useStudioAction(projectId, (c, id, req: { ids: string[]; dismissed: boolean }) =>
    c.studio.dismissFindings(id, req.ids, req.dismissed),
  );
  const off = new Set(doc.dismissed);
  const caps = new Map(
    doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, `${d.name} › ${c.name}`])),
  );
  const all = doc.evidence.filter((e) => e.sourceId === source.id);
  const dismissedCount = all.filter((e) => off.has(e.id)).length;
  const items = all.filter((e) => off.has(e.id) === showDismissed);
  const read = source.evidence;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="studio-source-findings">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{source.title}</h3>
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <span
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1 text-2xs",
            read?.status === "failed" ? "text-status-failed" : "text-muted-foreground",
          )}
        >
          {read?.status === "reading" && <Loader2 className="size-3 animate-spin" />}
          {evidenceStatus(read)}
          {read?.error ? `: ${read.error}` : ""}
          {read?.status === "done" && " that Plan uses"}
        </span>
        {read?.status !== "reading" && (
          <Button
            size="xs"
            variant="outline"
            disabled={again.isPending}
            title="Reads this source again; findings you dismissed stay dismissed"
            onClick={() => again.mutate(source.id)}
          >
            <RotateCw /> Read again
          </Button>
        )}
        {dismissedCount > 0 && (
          <div className="flex rounded-md border border-border p-0.5" role="tablist">
            {([false, true] as const).map((d) => (
              <button
                key={String(d)}
                type="button"
                role="tab"
                aria-selected={showDismissed === d}
                onClick={() => setShowDismissed(d)}
                className={cn(
                  SWITCH,
                  showDismissed === d && "bg-accent font-medium text-foreground",
                )}
              >
                {d ? `Dismissed (${dismissedCount})` : "In use"}
              </button>
            ))}
          </div>
        )}
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {items.length === 0 && (
          <li className="px-4 py-3 text-2xs text-muted-foreground">
            {read?.status === "reading" ? "Findings show here as it is read." : "No findings."}
          </li>
        )}
        {items.map((e) => (
          <li key={e.id} className="group border-b border-border px-4 py-2 text-xs">
            <div className="flex items-start gap-2">
              <span className={cn("min-w-0 flex-1", showDismissed && "text-muted-foreground")}>
                {e.claim}
              </span>
              <Button
                size="xs"
                variant="ghost"
                className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                disabled={dismiss.isPending}
                onClick={() => dismiss.mutate({ ids: [e.id], dismissed: !showDismissed })}
                title={showDismissed ? "Use this finding again" : "Leave this finding out of Plan"}
              >
                {showDismissed ? <RotateCcw /> : <EyeOff />}
                {showDismissed ? "Restore" : "Dismiss"}
              </Button>
            </div>
            <p className="mt-0.5 text-2xs text-muted-foreground">
              {KIND[e.kind]}
              {e.location ? ` · ${e.location}` : ""} ·{" "}
              {e.capabilityId
                ? (caps.get(e.capabilityId) ?? "Removed capability")
                : "Not on the map yet"}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
