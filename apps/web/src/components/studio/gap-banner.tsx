import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { andList, gapStale, lastGapRun } from "@/lib/gap-run";
import { useStudioAction } from "@/lib/studio";
import { time } from "./source-rows";
import { pendingChanges } from "./synth-bits";

/**
 * One line on Decisions and Backlog when what they show is from a gap analysis that ran before
 * the apps or the vision changed, or from before gap analysis was ever run: what is shown stays,
 * and the line says how to bring it up to date. On Decisions it can also set aside every gap still
 * waiting from then, after a count and a confirm, with Undo.
 */
export function GapBanner({
  projectId,
  view,
  clear = false,
}: {
  projectId: string;
  view: StudioView;
  /** Offer to set aside the gaps still waiting (Decisions). */
  clear?: boolean;
}) {
  const stale = gapStale(view);
  const never = !lastGapRun(view.doc);
  const running = view.doc.scans.some((s) => s.status === "running");
  if (running || (!stale && !never)) return null;
  if (never && view.doc.changes.length === 0 && view.doc.domains.length === 0) return null;
  const waiting = pendingChanges(view.doc);
  return (
    <div
      className="mx-5 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-status-waiting/40 bg-status-waiting/10 px-3 py-1.5 text-xs"
      data-testid="studio-gap-stale"
    >
      <span className="min-w-0 flex-1">
        {stale
          ? `From the gap analysis on ${time(stale.at)}, before ${andList(stale.changed)}. Update it on the Gap analysis page, with Run all or one area at a time.`
          : "From an earlier gap analysis. Update it on the Gap analysis page, with Run all or one area at a time."}
      </span>
      {clear && <ClearGaps projectId={projectId} ids={waiting.map((c) => c.id)} />}
      <Button size="xs" variant="outline" asChild>
        <Link
          to="/projects/$projectId/studio"
          params={{ projectId }}
          search={{ page: "synthesize" }}
        >
          Go to gap analysis
          <ArrowRight />
        </Link>
      </Button>
    </div>
  );
}

/** The decide endpoint takes this many at a time. */
const CHUNK = 1_000;

function ClearGaps({ projectId, ids }: { projectId: string; ids: string[] }) {
  const [asking, setAsking] = useState(false);
  const decide = useStudioAction(
    projectId,
    async (c, id, req: { ids: string[]; decision: "clear" | "reopen" }) => {
      let view: StudioView | undefined;
      for (let i = 0; i < req.ids.length; i += CHUNK)
        view = await c.studio.decideChanges(id, {
          ids: req.ids.slice(i, i + CHUNK),
          decision: req.decision,
          pick: null,
        });
      return view as StudioView;
    },
  );
  // What was set aside, kept for Undo after the list has emptied.
  const [cleared, setCleared] = useState<string[]>([]);
  const n = ids.length;
  const gaps = `${n.toLocaleString()} open ${n === 1 ? "gap" : "gaps"}`;
  return (
    <>
      {n > 0 && (
        <Button
          size="xs"
          variant="ghost"
          disabled={decide.isPending}
          onClick={() => setAsking(true)}
        >
          Clear these
        </Button>
      )}
      {n === 0 && cleared.length > 0 && (
        <Button
          size="xs"
          variant="ghost"
          disabled={decide.isPending}
          onClick={() =>
            decide.mutate({ ids: cleared, decision: "reopen" }, { onSuccess: () => setCleared([]) })
          }
        >
          Undo clearing
        </Button>
      )}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Set aside {gaps}?</AlertDialogTitle>
            <AlertDialogDescription>
              They came from an older gap analysis and may not be gaps any more. They're marked
              cleared, not turned down, so the next gap analysis can propose them again. What you
              already accepted, and its stories, stay as they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep them</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                decide.mutate(
                  { ids, decision: "clear" },
                  {
                    onSuccess: () => {
                      setCleared(ids);
                      toast(`Set aside ${gaps}`, {
                        action: {
                          label: "Undo",
                          onClick: () =>
                            decide.mutate(
                              { ids, decision: "reopen" },
                              { onSuccess: () => setCleared([]) },
                            ),
                        },
                      });
                    },
                  },
                )
              }
            >
              Set aside {n.toLocaleString()}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
