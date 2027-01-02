import type { StudioCapability, StudioView } from "@codefactory/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { SquareKanban } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { lastGapRun, runAllEstimate } from "@/lib/gap-run";
import { isLarge } from "./area-rows";
import { AreasPanel } from "./areas-panel";
import { BuiltCheck } from "./built-check";
import { CapabilityPanel } from "./capability-panel";
import { ChangesReview } from "./changes-review";
import { DebateView } from "./debate-view";
import { EvidencePanel } from "./evidence-panel";
import { GapBanner } from "./gap-banner";
import { bigOldApp, GapNext } from "./gap-next";
import { JobDial } from "./job-dial";
import { PlanMap, type PlanMapMode } from "./plan-map";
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
  change,
}: {
  projectId: string;
  view: StudioView;
  review?: boolean;
  /** The gap or question Decisions opens at. */
  change?: string;
}) {
  const { doc } = view;
  const [runId, setRunId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string[]>([]);
  const [evidence, setEvidence] = useState(false);
  const [mapMode, setMapMode] = useState<PlanMapMode>("gaps");
  const [opened, setOpened] = useState<StudioCapability | null>(null);
  const navigate = useNavigate();
  const latest = doc.scans[0];
  const lastRun = lastGapRun(doc);
  const run = doc.scans.find((s) => s.id === runId) ?? latest;
  // A codebase too large to read whole is worked through by area, so those lead.
  const areasFirst = isLarge(view) || bigOldApp(view) || doc.codebase?.scope === "areas";
  if (review) {
    return (
      <>
        <StudioHeader projectId={projectId} view={view} page="review" title="Decisions" />
        <StudioGuide projectId={projectId} view={view} page="review" />
        <GapBanner projectId={projectId} view={view} clear />
        <BuiltCheck projectId={projectId} view={view} />
        <ChangesReview
          projectId={projectId}
          view={view}
          start={change}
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
      <StudioHeader projectId={projectId} view={view} page="synthesize" title="Plan" />
      <StudioGuide projectId={projectId} view={view} page="synthesize" />
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto scroll-thin">
          <div className="space-y-4 px-5 py-4">
            <GapNext projectId={projectId} view={view} />
            <JobDial projectId={projectId} view={view} job="plan" />
            {areasFirst && <AreasPanel projectId={projectId} view={view} />}
            <SynthBoard
              projectId={projectId}
              view={view}
              run={latest}
              onEvidence={() => setEvidence(true)}
            >
              {latest ? (
                <RunLine projectId={projectId} run={latest} updatedAt={doc.updatedAt} />
              ) : lastRun ? (
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                  Last plan finished {time(lastRun)}.
                </p>
              ) : doc.changes.length > 0 ? (
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                  The gaps in Decisions are from an earlier plan. Run all takes{" "}
                  {runAllEstimate(view)}.
                </p>
              ) : (
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                  Not run yet. Run all takes {runAllEstimate(view)}. You can leave this page while
                  it runs.
                </p>
              )}
              <SynthesizeButton
                projectId={projectId}
                view={view}
                onStarted={() => setRunId(null)}
              />
            </SynthBoard>
            {!areasFirst && <AreasPanel projectId={projectId} view={view} />}
            <PlanMap
              view={view}
              mode={mapMode}
              onMode={setMapMode}
              onOpen={(c) => {
                setEvidence(false);
                setOpened(c);
              }}
            />
          </div>
          <div className="flex h-10 items-center gap-3 px-5">
            <h3
              className="text-sm font-semibold"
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
        {opened && !evidence && (
          <CapabilityPanel
            projectId={projectId}
            view={view}
            capability={opened}
            onClose={() => setOpened(null)}
            actions={
              <Button size="sm" variant="outline" asChild>
                <Link
                  to="/projects/$projectId/studio"
                  params={{ projectId }}
                  search={{ page: "backlog", mode: "list", cap: opened.id }}
                >
                  <SquareKanban /> See its work on the board
                </Link>
              </Button>
            }
          />
        )}
      </div>
    </>
  );
}
