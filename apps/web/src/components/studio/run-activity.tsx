import type { StudioScan, StudioView } from "@codefactory/contracts";
import { DEBATER_LABEL } from "./synth-bits";
import { Elapsed, Heartbeat } from "./work-progress";

/** Lines shown before the rest is counted. */
const MOST = 6;

export const RUN_STUCK =
  "It may be stuck: stop the run, then Resume carries on from the last step it finished.";

export const checkingCode = (run: StudioScan | undefined) =>
  run?.status === "running" && run.step?.startsWith("Checking each gap") === true;

/** The turns going on now, a line for each thing they are about. */
function workingOn(run: StudioScan): { name: string; doing: string; since: string }[] {
  const checking = checkingCode(run);
  const here = run.debate.filter((t) => (t.step === "check") === checking);
  const rows = new Map<string, { name: string; doing: string; since: string }>();
  for (const t of here) {
    if (t.status !== "running") continue;
    // On the map every turn is about the same thing, so the specialist names the line.
    const key = t.capabilityId ?? t.who;
    if (rows.has(key)) continue;
    // A capability's debate is timed from its first turn, anything else from its own.
    const first = checking ? t : here.find((x) => t.capabilityId && x.capabilityId === key);
    rows.set(key, {
      name: t.capabilityId ? t.about : DEBATER_LABEL[t.who],
      doing: checking ? "reading its code" : `round ${t.round}`,
      since: (first ?? t).at,
    });
  }
  return [...rows.values()];
}

/** What a running gap analysis is doing at the step on screen, each with its own time. */
export function RunActivity({ view, run }: { view: StudioView; run: StudioScan }) {
  const rows = workingOn(run);
  return (
    <div
      className="space-y-0.5 pb-1.5 pl-6.5 text-2xs text-muted-foreground"
      data-testid="studio-run-activity"
    >
      {rows.length > 0 ? (
        <ul>
          {rows.slice(0, MOST).map((r) => (
            <li key={r.name} className="flex gap-2 tabular-nums">
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="shrink-0">{r.doing}</span>
              <Elapsed since={r.since} className="w-10 shrink-0 text-right" />
            </li>
          ))}
          {rows.length > MOST && <li>and {rows.length - MOST} more</li>}
        </ul>
      ) : (
        // Nothing to list, so its sign of life stands here; otherwise it is under the board.
        <>
          {run.step && <p>{run.step}</p>}
          <Heartbeat
            updatedAt={view.doc.updatedAt}
            since={run.stepAt ?? run.startedAt}
            stuck={RUN_STUCK}
          />
        </>
      )}
    </div>
  );
}
