import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { andList, gapStale, lastGapRun } from "@/lib/gap-run";
import { time } from "./source-rows";

/**
 * One line on Decisions and Backlog when what they show is from a gap analysis that ran before
 * the apps or the vision changed, or from before gap analysis was ever run: what is shown stays,
 * and the line says how to bring it up to date.
 */
export function GapBanner({ projectId, view }: { projectId: string; view: StudioView }) {
  const stale = gapStale(view);
  const never = !lastGapRun(view.doc);
  const running = view.doc.scans.some((s) => s.status === "running");
  if (running || (!stale && !never)) return null;
  if (never && view.doc.changes.length === 0 && view.doc.domains.length === 0) return null;
  return (
    <div
      className="mx-5 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-status-waiting/40 bg-status-waiting/10 px-3 py-1.5 text-xs"
      data-testid="studio-gap-stale"
    >
      <span className="min-w-0 flex-1">
        {stale
          ? `From the gap analysis on ${time(stale.at)}, before ${andList(stale.changed)}. Run gap analysis again to update.`
          : "From an earlier gap analysis. Run gap analysis to bring it up to date."}
      </span>
      <Button size="xs" variant="outline" asChild>
        <Link
          to="/projects/$projectId/studio"
          params={{ projectId }}
          search={{ page: "synthesize" }}
        >
          <RefreshCw />
          Run gap analysis
        </Link>
      </Button>
    </div>
  );
}
