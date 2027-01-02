import type { StudioScan, StudioView } from "@codefactory/contracts";
import { Check, CircleX, Loader2, Play, Square } from "lucide-react";
import { useState } from "react";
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
import { useStudioAction } from "@/lib/studio";
import { evidenceStatus } from "./evidence-list";
import { RUN_STUCK } from "./run-activity";
import { RunLog } from "./run-log";
import { time } from "./source-rows";
import { usageText } from "./synth-bits";
import { Bar, Elapsed, Heartbeat, share, stepProgress } from "./work-progress";

/** The latest synthesis: what it is reading, and its line in the card's footer. */

/** While sources are read: each one's state, and the claims so far. */
export function ReadingNow({ view }: { view: StudioView }) {
  const { doc } = view;
  const reads = [
    ...doc.sources
      .filter((s) => s.kind !== "legacy" && s.kind !== "site")
      .map((s) => ({ id: s.id, title: s.title, read: s.evidence })),
    { id: "code", title: "Code", read: doc.codeEvidence },
  ];
  return (
    <div className="space-y-0.5 pb-1.5 pl-6.5" data-testid="studio-reading-now">
      {reads.map((r) => (
        <p
          key={r.id}
          className="flex items-center gap-1.5 text-2xs"
          title={r.read?.error ?? undefined}
        >
          {r.read?.status === "reading" ? (
            <Loader2 className="size-3 shrink-0 animate-spin text-status-running" />
          ) : r.read?.status === "failed" ? (
            <CircleX className="size-3 shrink-0 text-status-failed" />
          ) : r.read?.status === "done" ? (
            <Check className="size-3 shrink-0 text-status-done" />
          ) : (
            <span className="size-3 shrink-0" />
          )}
          <span className="min-w-0 flex-1 truncate">{r.title}</span>
          <span
            className={r.read?.status === "failed" ? "text-status-failed" : "text-muted-foreground"}
          >
            {r.read?.status === "failed"
              ? (r.read.error ?? "Couldn't be read")
              : evidenceStatus(r.read)}
          </span>
        </p>
      ))}
      <p className="text-2xs text-muted-foreground tabular-nums">
        A source can take a few minutes; one that doesn't answer is given up on.
      </p>
    </div>
  );
}

/**
 * The latest run in one line, with a heartbeat while it runs (what it's doing, how long this step
 * has taken, how far it is, when it last got further, tokens so far), Cancel while it runs, and Resume once it stopped: Resume carries on
 * from the last step it finished.
 */
export function RunLine({
  projectId,
  run,
  updatedAt,
}: {
  projectId: string;
  run: StudioScan;
  /** When the studio's record last changed: the run's sign of life. */
  updatedAt: string;
}) {
  const running = run.status === "running";
  const counted = running ? (run.progress ?? stepProgress(run.step)) : null;
  const cancel = useStudioAction(projectId, (c, id, r: string) => c.studio.cancelScan(id, r));
  const resume = useStudioAction(projectId, (c, id, r: string) => c.studio.resumeScan(id, r));
  const done = run.checkpoint?.done.length ?? 0;
  const [stopping, setStopping] = useState(false);
  return (
    <div className="min-w-0 flex-1 basis-72 space-y-1 text-xs" data-testid="studio-run">
      <AlertDialog open={stopping} onOpenChange={setStopping}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop this run?</AlertDialogTitle>
            <AlertDialogDescription>
              What it has finished so far is kept. Resume carries on from the last step it finished;
              nothing waits for you until a run completes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep running</AlertDialogCancel>
            <AlertDialogAction onClick={() => cancel.mutate(run.id)}>Stop run</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span className="text-sm font-semibold">
          {running
            ? `${run.summary || "Finding the gaps"}…`
            : run.status === "done"
              ? run.focus
                ? `Last run: ${run.focus}`
                : "Last run"
              : "Last run stopped"}
        </span>
        <span className="text-2xs text-muted-foreground">
          {time(run.startedAt)}
          {running && (
            <>
              {" · running "}
              <Elapsed since={run.startedAt} />
            </>
          )}
        </span>
        <span
          className="text-2xs text-muted-foreground tabular-nums"
          data-testid="studio-run-usage"
        >
          {usageText(run.usage)}
        </span>
        {running && (
          <Button
            size="sm"
            variant="outline"
            disabled={cancel.isPending}
            onClick={() => setStopping(true)}
          >
            <Square className="size-2.5 fill-current" /> Stop run
          </Button>
        )}
        {run.status === "failed" && (
          <Button
            size="sm"
            variant="outline"
            disabled={resume.isPending}
            onClick={() => resume.mutate(run.id)}
          >
            <Play /> {run.checkpoint ? "Resume" : "Try again"}
          </Button>
        )}
      </div>
      {running && run.step && (
        <p className="text-muted-foreground" data-testid="studio-scan-step">
          {run.step}
        </p>
      )}
      {running && (
        <Bar
          at={counted && counted.total > 0 ? share(counted) : null}
          label={run.step ?? "This step"}
          className="h-2 max-w-xl"
        />
      )}
      {running && (
        <Heartbeat updatedAt={updatedAt} since={run.stepAt ?? run.startedAt} stuck={RUN_STUCK} />
      )}
      {running && <RunLog run={run} />}
      {run.status === "failed" && run.summary && (
        <p className="text-muted-foreground">{run.summary}</p>
      )}
      {run.error && (
        <p className="text-status-failed">
          {run.error}
          {run.status === "failed" && run.checkpoint
            ? ` The map and ${done} breakdown${done === 1 ? "" : "s"} are kept; Resume carries on from there.`
            : ""}
        </p>
      )}
    </div>
  );
}
