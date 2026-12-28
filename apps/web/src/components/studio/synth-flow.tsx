import type { StudioScan, StudioView } from "@codefactory/contracts";
import { Check, CircleX, Loader2, Play, Square } from "lucide-react";
import { useEffect, useState } from "react";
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
import { time } from "./source-rows";
import { usageText } from "./synth-bits";

/** The latest synthesis: what it is reading, and its line in the card's footer. */

/** While sources are read: each one's state, the claims so far and how long it has taken. */
export function ReadingNow({ view, run }: { view: StudioView; run: StudioScan | undefined }) {
  const { doc } = view;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  const reads = [
    ...doc.sources
      .filter((s) => s.kind !== "legacy")
      .map((s) => ({ id: s.id, title: s.title, read: s.evidence })),
    { id: "code", title: "Code", read: doc.codeEvidence },
  ];
  const secs = run ? Math.max(0, Math.round((now - new Date(run.startedAt).getTime()) / 1_000)) : 0;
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
        {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")} so far. A source can take a few
        minutes; each gives up after six.
      </p>
    </div>
  );
}

/** Seconds since `iso` as m:ss, ticking each second. */
function useClock(iso: string | null): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!iso) return;
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [iso]);
  if (!iso) return "";
  const secs = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1_000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

/**
 * The latest run in one line, with a heartbeat while it runs (what it's doing, how long this step
 * has taken, tokens so far), Cancel while it runs, and Resume once it stopped: Resume carries on
 * from the last step it finished.
 */
export function RunLine({ projectId, run }: { projectId: string; run: StudioScan }) {
  const running = run.status === "running";
  const stepClock = useClock(running ? (run.stepAt ?? run.startedAt) : null);
  const runClock = useClock(running ? run.startedAt : null);
  const cancel = useStudioAction(projectId, (c, id, r: string) => c.studio.cancelScan(id, r));
  const resume = useStudioAction(projectId, (c, id, r: string) => c.studio.resumeScan(id, r));
  const done = run.checkpoint?.done.length ?? 0;
  const [stopping, setStopping] = useState(false);
  return (
    <div className="min-w-0 flex-1 basis-72 space-y-0.5 text-xs" data-testid="studio-run">
      <AlertDialog open={stopping} onOpenChange={setStopping}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop this run?</AlertDialogTitle>
            <AlertDialogDescription>
              What it has finished so far is kept. Resume carries on from the last step it finished;
              nothing reaches Review until a run completes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep running</AlertDialogCancel>
            <AlertDialogAction onClick={() => cancel.mutate(run.id)}>Stop run</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span className="font-medium">
          {running
            ? `${run.summary || "Synthesizing"}…`
            : run.status === "done"
              ? run.focus
                ? `Last run: ${run.focus}`
                : "Last run"
              : "Last run stopped"}
        </span>
        <span className="text-2xs text-muted-foreground">
          {time(run.startedAt)}
          {running && ` · running ${runClock}`}
        </span>
        <span
          className="text-2xs text-muted-foreground tabular-nums"
          data-testid="studio-run-usage"
        >
          {usageText(run.usage)}
        </span>
        {running && (
          <Button
            size="xs"
            variant="outline"
            className="text-muted-foreground"
            disabled={cancel.isPending}
            onClick={() => setStopping(true)}
          >
            <Square className="size-2.5 fill-current" /> Stop run
          </Button>
        )}
        {run.status === "failed" && (
          <Button
            size="xs"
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
          {run.step} · this step {stepClock}
        </p>
      )}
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
      {running && (
        <p className="max-w-2xl text-2xs break-words whitespace-normal text-muted-foreground">
          Each agent call gets up to six minutes and one more try. A specialist that still doesn't
          answer is marked and the debate goes on without them.
        </p>
      )}
    </div>
  );
}
