import type { StudioScan, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, CircleX, Loader2, Play, Square } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { evidenceStatus } from "./evidence-list";
import { time } from "./source-rows";
import { newEvidence, pendingChanges, usageText } from "./synth-bits";

/** The Synthesize page's flow strip and its latest run's line. */

type State = "done" | "now" | "todo" | "failed";

function FlowStep({
  n,
  title,
  line,
  state,
  children,
}: {
  n: number;
  title: string;
  line: string;
  state: State;
  children?: ReactNode;
}) {
  return (
    <li
      className={cn(
        "min-w-0 flex-1 space-y-0.5 rounded-md border px-3 py-2",
        state === "now" ? "border-primary/60 bg-accent/40" : "border-border",
      )}
    >
      <div className="flex items-center gap-1.5 text-2xs font-medium">
        {state === "done" ? (
          <Check className="size-3 text-status-done" />
        ) : state === "now" ? (
          <Loader2 className="size-3 animate-spin text-status-running" />
        ) : state === "failed" ? (
          <CircleX className="size-3 text-status-failed" />
        ) : (
          <span className="text-muted-foreground tabular-nums">{n}</span>
        )}
        {title}
      </div>
      <p className="text-2xs text-muted-foreground">{line}</p>
      {children}
    </li>
  );
}

export function Flow({
  projectId,
  view,
  run,
  onEvidence,
}: {
  projectId: string;
  view: StudioView;
  run: StudioScan | undefined;
  onEvidence: () => void;
}) {
  const doc = view.doc;
  const unmapped = doc.evidence.filter((e) => !e.capabilityId).length;
  const sources = doc.sources.filter((s) => s.kind !== "legacy").length;
  const fresh = newEvidence(doc);
  const pending = pendingChanges(doc).length;
  const running = run?.status === "running";
  const mapTurns = run?.debate.filter((t) => !t.capabilityId) ?? [];
  const mapDone = mapTurns.some((t) => t.step === "agree" && t.status === "done");
  const p = run?.progress;
  const reading = running && mapTurns.length === 0;
  const evidenceState: State = reading ? "now" : doc.evidence.length > 0 ? "done" : "todo";
  const mapState: State = !run
    ? "todo"
    : running
      ? mapDone
        ? "done"
        : reading
          ? "todo"
          : "now"
      : run.status === "failed" && !mapDone
        ? "failed"
        : "done";
  const breakState: State = !run
    ? "todo"
    : running
      ? mapDone
        ? "now"
        : "todo"
      : run.status === "failed"
        ? "failed"
        : "done";
  return (
    <ol
      className="flex flex-wrap gap-2 px-5 py-3"
      aria-label="How synthesis works"
      data-testid="studio-flow"
    >
      <FlowStep
        n={1}
        title="Evidence"
        state={evidenceState}
        line={
          doc.evidence.length === 0
            ? "Each source you add is read into short claims, each citing where it came from."
            : `${doc.evidence.length} claims from ${sources} sources and the code${fresh ? `, ${fresh} new` : ""}${unmapped ? `, ${unmapped} not on the map yet` : ""}.`
        }
      >
        {reading && <ReadingNow view={view} run={run} />}
        <button
          type="button"
          onClick={onEvidence}
          className="text-2xs text-primary hover:underline"
        >
          See the evidence
        </button>
      </FlowStep>
      <FlowStep
        n={2}
        title="Panel debates the map"
        state={mapState}
        line="The lead analyst drafts domains and capabilities; four specialists critique; they agree."
      />
      <FlowStep
        n={3}
        title="Gaps broken down"
        state={breakState}
        line={
          p && p.total > 0
            ? `${p.done} of ${p.total} capabilities broken into epics and stories.`
            : "Each partly built or missing capability gets epics, stories and acceptance criteria, debated the same way."
        }
      />
      <FlowStep
        n={4}
        title="You review"
        state={pending > 0 ? "now" : run?.status === "done" ? "done" : "todo"}
        line={
          pending > 0
            ? `${pending} changes wait for your accept or reject.`
            : "The first synthesis fills an empty map; after that each change waits for you."
        }
      />
      <FlowStep
        n={5}
        title="Backlog"
        state={doc.domains.length > 0 ? "done" : "todo"}
        line="Accepted changes land on the map. Accept stories there and hand them to the factory."
      >
        <Link
          to="/projects/$projectId/studio"
          params={{ projectId }}
          search={{ page: "backlog" }}
          className="flex items-center gap-1 text-2xs text-primary hover:underline"
        >
          Open the backlog <ArrowRight className="size-3" />
        </Link>
      </FlowStep>
    </ol>
  );
}

/** While sources are read: each one's state, the claims so far and how long it has taken. */
function ReadingNow({ view, run }: { view: StudioView; run: StudioScan | undefined }) {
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
    <div className="space-y-0.5 pt-1" data-testid="studio-reading-now">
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
      <p className="text-3xs text-muted-foreground tabular-nums">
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
  return (
    <div
      className="space-y-0.5 border-y border-border bg-accent/20 px-5 py-2 text-xs"
      data-testid="studio-run"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span className="font-medium">
          {running
            ? `${run.summary || "Synthesizing"}…`
            : run.status === "done"
              ? run.focus
                ? `Synthesis of ${run.focus}`
                : "Synthesis finished"
              : "Synthesis stopped"}
        </span>
        <span className="text-2xs text-muted-foreground">
          {time(run.startedAt)}
          {running && ` · running ${runClock}`}
        </span>
        <span
          className="ml-auto text-2xs text-muted-foreground tabular-nums"
          data-testid="studio-run-usage"
        >
          {usageText(run.usage)}
        </span>
        {running && (
          <Button
            size="xs"
            variant="ghost"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate(run.id)}
          >
            <Square /> Cancel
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
      {run.status !== "running" && run.summary && (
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
        <p className="text-3xs text-muted-foreground">
          Each agent call gets up to six minutes and one more try. A specialist that still doesn't
          answer is marked and the debate goes on without them.
        </p>
      )}
    </div>
  );
}
