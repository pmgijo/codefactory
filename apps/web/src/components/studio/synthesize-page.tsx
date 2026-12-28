import type { StudioView } from "@codefactory/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { currentStateDone } from "@/lib/studio";
import { ChangesReview } from "./changes-review";
import { DebateView } from "./debate-view";
import { EvidencePanel } from "./evidence-panel";
import { time } from "./source-rows";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";
import { SynthesizeButton } from "./synth-bits";
import { SynthBoard } from "./synth-board";
import { RunLine } from "./synth-flow";

/**
 * Synthesize: the one step that changes the map. One card shows what goes in, what it does and
 * what comes out, with the latest run and the button in its footer; under it, what the
 * specialists agreed, topic by topic, for the latest run or an earlier one. The changes it
 * proposes wait on the Review page (`review`), which shares this component so a change can open
 * its debate.
 */

export function SynthesizePage({
  projectId,
  view,
  review = false,
}: {
  projectId: string;
  view: StudioView;
  review?: boolean;
}) {
  const { doc } = view;
  const [focus, setFocus] = useState("");
  const [runId, setRunId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string[]>([]);
  const [evidence, setEvidence] = useState(false);
  const navigate = useNavigate();
  const latest = doc.scans[0];
  const run = doc.scans.find((s) => s.id === runId) ?? latest;
  if (review) {
    return (
      <>
        <StudioHeader title="Review" />
        <StudioGuide projectId={projectId} view={view} page="review" />
        <ChangesReview
          projectId={projectId}
          view={view}
          onShowDebate={(change) => {
            setRunId(change.runId);
            setHighlight(change.debate);
            void navigate({
              to: "/projects/$projectId/studio",
              params: { projectId },
              search: { page: "synthesize" },
            });
          }}
        />
      </>
    );
  }
  return (
    <>
      <StudioHeader title="Synthesize" />
      <StudioGuide projectId={projectId} view={view} page="synthesize" />
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto scroll-thin">
          <div className="px-5 py-4">
            <SynthBoard
              projectId={projectId}
              view={view}
              run={latest}
              onEvidence={() => setEvidence(true)}
            >
              {latest ? (
                <RunLine projectId={projectId} run={latest} />
              ) : (
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">Not run yet</p>
              )}
              {latest?.status !== "running" && currentStateDone(view) && (
                <Input
                  aria-label="Synthesis focus"
                  placeholder="Focus on one area (optional)"
                  value={focus}
                  onChange={(e) => setFocus(e.target.value)}
                  className="h-7 w-56 text-xs"
                />
              )}
              <SynthesizeButton
                projectId={projectId}
                view={view}
                focus={focus}
                onStarted={() => {
                  setFocus("");
                  setRunId(null);
                }}
              />
            </SynthBoard>
          </div>
          <div className="flex h-10 items-center gap-3 px-5">
            <h3
              className="text-xs font-medium"
              title="Only what the specialists' review changed or settled; the full debate opens under each"
            >
              Where the debate changed things
            </h3>
            {doc.scans.length > 1 && (
              <select
                aria-label="Run to show"
                value={run?.id}
                onChange={(e) => {
                  setRunId(e.target.value);
                  setHighlight([]);
                }}
                className="ml-auto h-6 max-w-72 rounded-md border border-input bg-background px-1.5 text-xs text-muted-foreground"
              >
                {doc.scans.map((s, i) => (
                  <option key={s.id} value={s.id}>
                    {i === 0 ? "Last run" : "Run"}, {time(s.startedAt)}
                    {s.focus && `, ${s.focus}`}
                  </option>
                ))}
              </select>
            )}
          </div>
          <DebateView doc={doc} run={run} highlight={highlight} />
        </div>
        {evidence && <EvidencePanel view={view} onClose={() => setEvidence(false)} />}
      </div>
    </>
  );
}
