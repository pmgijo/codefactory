import type { StudioChange, StudioScan, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, CircleX, Loader2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ChangesReview } from "./changes-review";
import { DebateView } from "./debate-view";
import { time } from "./source-rows";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";
import { newEvidence, pendingChanges, SynthesizeButton, usageText } from "./synth-bits";

/**
 * Synthesize: the one step that changes the map. Its flow reads left to right (evidence, the
 * panel's debate on the map, each gap broken down, your review, the backlog) with where the latest
 * run is; below it the changes to review, the debate, and earlier runs.
 */

type Tab = "changes" | "debate" | "history";
const TAB =
  "flex h-7 items-center rounded-[5px] px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground";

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

function Flow({
  projectId,
  view,
  run,
}: {
  projectId: string;
  view: StudioView;
  run: StudioScan | undefined;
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
        <Link
          to="/projects/$projectId/studio"
          params={{ projectId }}
          search={{ page: "evidence" }}
          className="text-2xs text-primary hover:underline"
        >
          See the evidence
        </Link>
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

function RunLine({ run }: { run: StudioScan }) {
  return (
    <div
      className="space-y-0.5 border-y border-border bg-accent/20 px-5 py-2 text-xs"
      data-testid="studio-run"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span className="font-medium">
          {run.status === "running"
            ? `${run.summary || "Synthesizing"}…`
            : run.status === "done"
              ? run.focus
                ? `Synthesis of ${run.focus}`
                : "Synthesis finished"
              : "Synthesis failed"}
        </span>
        <span className="text-2xs text-muted-foreground">{time(run.startedAt)}</span>
        <span
          className="ml-auto text-2xs text-muted-foreground tabular-nums"
          data-testid="studio-run-usage"
        >
          {usageText(run.usage)}
        </span>
      </div>
      {run.status === "running" && run.step && (
        <p className="text-muted-foreground" data-testid="studio-scan-step">
          {run.step}
        </p>
      )}
      {run.status !== "running" && run.summary && (
        <p className="text-muted-foreground">{run.summary}</p>
      )}
      {run.error && <p className="text-status-failed">{run.error}</p>}
    </div>
  );
}

export function SynthesizePage({ projectId, view }: { projectId: string; view: StudioView }) {
  const { doc } = view;
  const [focus, setFocus] = useState("");
  const pending = pendingChanges(doc).length;
  const [tab, setTab] = useState<Tab>(() =>
    pending > 0 ? "changes" : doc.scans[0]?.status === "running" ? "debate" : "changes",
  );
  const [runId, setRunId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string[]>([]);
  const run = doc.scans.find((s) => s.id === runId) ?? doc.scans[0];
  const showDebate = (change: StudioChange) => {
    setRunId(change.runId);
    setHighlight(change.debate);
    setTab("debate");
  };
  return (
    <>
      <StudioHeader title="Synthesize">
        <Input
          aria-label="Synthesis focus"
          placeholder="Focus (optional), such as Valuation"
          value={focus}
          onChange={(e) => setFocus(e.target.value)}
          className="h-7 w-56 text-xs"
        />
        <SynthesizeButton
          projectId={projectId}
          view={view}
          focus={focus}
          onStarted={() => {
            setFocus("");
            setRunId(null);
            setTab("debate");
          }}
        />
      </StudioHeader>
      <StudioGuide projectId={projectId} view={view} page="synthesize" />
      <Flow projectId={projectId} view={view} run={doc.scans[0]} />
      {doc.scans[0] && <RunLine run={doc.scans[0]} />}
      <div className="flex items-center gap-1 border-b border-border px-4 py-1">
        {(
          [
            ["changes", "Review changes", pending],
            ["debate", "Debate", null],
            ["history", "Runs", doc.scans.length],
          ] as const
        ).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cn(TAB, tab === key && "bg-accent font-medium text-foreground")}
          >
            {label}
            {count ? <span className="ml-1.5 text-2xs text-muted-foreground">{count}</span> : null}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {tab === "changes" && (
          <ChangesReview projectId={projectId} view={view} onShowDebate={showDebate} />
        )}
        {tab === "debate" && (
          <>
            {run && run.id !== doc.scans[0]?.id && (
              <p className="px-5 pt-3 text-2xs text-muted-foreground">
                The debate of the run on {time(run.startedAt)}.{" "}
                <button
                  type="button"
                  className="text-primary hover:underline"
                  onClick={() => setRunId(null)}
                >
                  Show the latest
                </button>
              </p>
            )}
            <DebateView doc={doc} run={run} highlight={highlight} />
          </>
        )}
        {tab === "history" && (
          <ul data-testid="studio-scans">
            {doc.scans.map((s) => (
              <li key={s.id} className="border-b border-border">
                <button
                  type="button"
                  onClick={() => {
                    setRunId(s.id);
                    setHighlight([]);
                    setTab("debate");
                  }}
                  className="flex w-full items-center gap-2.5 px-5 py-2 text-left text-[13px] hover:bg-accent/40"
                >
                  {s.status === "running" ? (
                    <Loader2 className="size-3.5 animate-spin text-status-running" />
                  ) : s.status === "done" ? (
                    <Check className="size-3.5 text-status-done" />
                  ) : (
                    <CircleX className="size-3.5 text-status-failed" />
                  )}
                  <span className="min-w-0 truncate font-medium">
                    {s.focus ? s.summary || s.focus : s.summary || "Synthesis"}
                  </span>
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {time(s.startedAt)}
                  </span>
                  <span className="ml-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
                    {usageText(s.usage)}
                  </span>
                </button>
              </li>
            ))}
            {doc.scans.length === 0 && (
              <li className="px-5 py-4 text-xs text-muted-foreground">No runs yet.</li>
            )}
          </ul>
        )}
      </div>
    </>
  );
}
