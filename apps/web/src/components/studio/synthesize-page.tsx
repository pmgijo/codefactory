import type { StudioChange, StudioView } from "@codefactory/contracts";
import { Check, CircleX, Loader2 } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ChangesReview } from "./changes-review";
import { DebateView } from "./debate-view";
import { EvidencePanel } from "./evidence-panel";
import { time } from "./source-rows";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";
import { pendingChanges, SynthesizeButton, usageText } from "./synth-bits";
import { Flow, RunLine } from "./synth-flow";
import { SynthInputs } from "./synth-inputs";

/**
 * Synthesize: the one step that changes the map. Its flow reads left to right (evidence, the
 * panel's debate on the map, each gap broken down, your review, the backlog) with where the latest
 * run is; below it the changes to review, the debate, and earlier runs.
 */

type Tab = "changes" | "debate" | "history";
const TAB =
  "flex h-7 items-center rounded-[5px] px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground";

export function SynthesizePage({ projectId, view }: { projectId: string; view: StudioView }) {
  const { doc } = view;
  const [focus, setFocus] = useState("");
  const pending = pendingChanges(doc).length;
  const [tab, setTab] = useState<Tab>(() =>
    pending > 0 ? "changes" : doc.scans[0]?.status === "running" ? "debate" : "changes",
  );
  const [runId, setRunId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string[]>([]);
  const [evidence, setEvidence] = useState(false);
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
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto scroll-thin">
          <SynthInputs projectId={projectId} view={view} />
          <Flow
            projectId={projectId}
            view={view}
            run={doc.scans[0]}
            onEvidence={() => setEvidence(true)}
          />
          {doc.scans[0] && <RunLine projectId={projectId} run={doc.scans[0]} />}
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
                {count ? (
                  <span className="ml-1.5 text-2xs text-muted-foreground">{count}</span>
                ) : null}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1">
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
                      className="flex w-full items-center gap-2.5 px-5 py-2 text-left text-xs hover:bg-accent/40"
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
        </div>
        {evidence && <EvidencePanel view={view} onClose={() => setEvidence(false)} />}
      </div>
    </>
  );
}
