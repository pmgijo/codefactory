import type { StudioScan, StudioView } from "@codefactory/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { liveFindings } from "./evidence-list";
import { StepMark, type StepState } from "./step-mark";
import { ReadingNow } from "./synth-flow";

/** One row of a list: a mark, what it is, a hint under it, and its value on the right. */
export function Row({
  mark,
  label,
  hint,
  value,
  tone,
}: {
  mark: ReactNode;
  label: string;
  hint: string;
  value?: ReactNode;
  tone?: string;
}) {
  return (
    <span className="flex items-start gap-2.5 py-1.5">
      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-3.5">
        {mark}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3 text-xs">
          <span>{label}</span>
          {value && <span className={cn("shrink-0 font-medium tabular-nums", tone)}>{value}</span>}
        </span>
        <span className="block text-2xs leading-relaxed text-muted-foreground">{hint}</span>
      </span>
    </span>
  );
}

/**
 * How a synthesis works, in five steps, with what the given run did at each: read the inputs,
 * draft, debate, check each change adds value, and sort what's left for the person. Shown on the
 * Synthesize page and behind "How this was decided" in Review. Runs from before the counts were
 * kept show a dash.
 */
export function SynthSteps({
  view,
  run,
  onEvidence,
}: {
  view: StudioView;
  run: StudioScan | undefined;
  onEvidence?: () => void;
}) {
  const findings = liveFindings(view).length;
  const running = run?.status === "running";
  const failed = run?.status === "failed";
  const done = run?.status === "done";
  const mapTurns = run?.debate.filter((t) => !t.capabilityId) ?? [];
  const mapDone = mapTurns.some((t) => t.step === "agree" && t.status === "done");
  const reading = running && mapTurns.length === 0;
  const gating = running && run?.step?.startsWith("Checking that each change") === true;
  const p = run?.progress;
  const state = (reached: boolean, current: boolean): StepState =>
    !run ? "todo" : current ? (failed ? "failed" : "now") : reached ? "done" : "todo";
  const changes = run ? view.doc.changes.filter((c) => c.runId === run.id) : [];
  const questions = changes.filter((c) => c.op === "dispute" || c.op === "conflict").length;
  const f = run?.funnel;
  const skipped = (run?.leftOut ?? []).filter(
    (l) => l.why === "Already built" || l.why === "Already in the backlog",
  ).length;
  const dash = done ? "—" : undefined;
  const first = (
    <Row
      mark={<StepMark n={1} state={reading ? "now" : run ? "done" : "todo"} />}
      label="Reads what you gave it"
      hint="What exists, the vision and your findings."
      value={findings > 0 ? `${findings} findings` : undefined}
    />
  );
  return (
    <ol aria-label="How synthesis works" data-testid="studio-flow">
      <li>
        {onEvidence ? (
          <button
            type="button"
            onClick={onEvidence}
            disabled={findings === 0}
            title={findings > 0 ? "See the findings" : undefined}
            className="-mx-2 block w-[calc(100%+1rem)] rounded-md px-2 text-left enabled:hover:bg-accent/50"
          >
            {first}
          </button>
        ) : (
          first
        )}
        {reading && run && <ReadingNow view={view} run={run} />}
      </li>
      <li>
        <Row
          mark={<StepMark n={2} state={state(mapDone || done, running && !reading && !mapDone)} />}
          label="Names the gaps"
          hint="Each rests on a goal, a finding or unfinished code, and is checked in the code."
          value={f ? `${f.proposed} proposed` : dash}
        />
      </li>
      <li>
        <Row
          mark={<StepMark n={3} state={state(done || gating, running && mapDone && !gating)} />}
          label="Plans and questions them"
          hint="Specialists challenge each plan; only real decisions reach you."
          value={
            running && p && p.total > 0
              ? `${p.done} of ${p.total}`
              : done
                ? questions
                  ? `${questions} for you`
                  : "Settled"
                : undefined
          }
        />
      </li>
      {running && run && p && p.total > 0 && <NowDebating run={run} />}
      <li>
        <Row
          mark={<StepMark n={4} state={state(done, gating)} />}
          label="Keeps what is worth doing"
          hint={`Low-value and duplicate work is left out, with the reason.${skipped > 0 ? ` Skipped ${skipped} already built or already in backlog.` : ""}`}
          value={f ? `${f.proposed - f.kept} left out` : dash}
        />
      </li>
      <li>
        <Row
          mark={<StepMark n={5} state={state(done, false)} />}
          label="Puts the most valuable first"
          hint="The top five lead; the rest are grouped by area."
          value={
            done && changes.length > 0
              ? `${changes.length} for you`
              : done
                ? "Nothing to review"
                : undefined
          }
        />
      </li>
    </ol>
  );
}

/**
 * The capabilities being debated right now, each with the round it's in and how long it has
 * run, so a long run reads as slow and not stuck. The count above moves only as each one finishes.
 */
function NowDebating({ run }: { run: StudioScan }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  const live = new Map<string, { about: string; round: number; since: number }>();
  for (const t of run.debate) {
    if (!t.capabilityId) continue;
    const at = new Date(t.at).getTime();
    const was = live.get(t.capabilityId);
    live.set(t.capabilityId, {
      about: t.about,
      round: Math.max(was?.round ?? 1, t.round),
      since: Math.min(was?.since ?? at, at),
    });
  }
  const running = new Set(
    run.debate.filter((t) => t.status === "running" && t.capabilityId).map((t) => t.capabilityId),
  );
  const rows = [...live.entries()].filter(([id]) => running.has(id)).map(([, v]) => v);
  if (rows.length === 0) return null;
  const clock = (since: number) => {
    const secs = Math.max(0, Math.round((now - since) / 1_000));
    return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  };
  return (
    <li className="pb-1 pl-6.5 text-2xs text-muted-foreground" data-testid="studio-now-debating">
      <p>Debating now, a few at a time; the count moves as each one finishes:</p>
      <ul>
        {rows.map((r) => (
          <li key={r.about} className="flex gap-2 tabular-nums">
            <span className="min-w-0 flex-1 truncate">{r.about}</span>
            <span className="shrink-0">round {r.round} of 2</span>
            <span className="w-10 shrink-0 text-right">{clock(r.since)}</span>
          </li>
        ))}
      </ul>
    </li>
  );
}
