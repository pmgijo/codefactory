import type { GateTrailStep, WorkerRole } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ProviderMark } from "@/components/common/bits";
import { ageShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { GATE_LABEL } from "./gate-node";
import type { RailWorker } from "./workers";

/** What a step says beside its node: its name, its worker and its note. */

const ROLE: Record<WorkerRole, string> = {
  nobody: "nobody",
  analyst: "analyst",
  builder: "builder",
  reviewer: "reviewer",
  person: "you",
  agent: "this session",
};

/** "6m" into its turn, or "just started". */
function turnAge(startedAt: string, now: number): string {
  const age = ageShort(startedAt, now);
  return age === "now" ? "just started" : age;
}

function Worker({
  step,
  worker,
  now,
}: {
  step: GateTrailStep;
  worker: RailWorker | undefined;
  now: number;
}) {
  const role = ROLE[step.worker];
  if (!step.sessionId)
    return (
      <span className="truncate text-2xs text-muted-foreground" data-testid="gate-rail-worker">
        {role}
      </span>
    );
  // The turn in progress belongs to the step the work is at, not to the session's earlier steps.
  const running = step.current && worker?.turnStartedAt ? turnAge(worker.turnStartedAt, now) : null;
  const hint = worker
    ? [worker.provider, worker.model].filter(Boolean).join(" · ")
    : "Open the session";
  return (
    <Link
      to="/sessions/$sessionId"
      params={{ sessionId: step.sessionId }}
      title={hint}
      aria-label={`Open the ${role}'s session`}
      className="inline-flex max-w-full items-center gap-1 self-start text-2xs text-primary hover:underline"
      data-testid="gate-rail-worker"
    >
      {worker && <ProviderMark provider={worker.providerId} className="size-3" />}
      <span className="truncate">{role}</span>
      {running && (
        <span className="shrink-0 tabular-nums text-muted-foreground" title="This turn so far">
          · {running}
        </span>
      )}
    </Link>
  );
}

/**
 * The step's text. The current and failed steps keep a subtle tint; its padding is pulled back
 * by a negative margin so the text of every step starts at the same place.
 */
export function StepText({
  step,
  name,
  worker,
  now,
  clampNote,
  className,
}: {
  step: GateTrailStep;
  name: string;
  worker: RailWorker | undefined;
  now: number;
  /** Keep the note to two lines (in a row, where steps sit side by side). */
  clampNote: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "-mx-1.5 flex min-w-0 flex-col gap-0.5 rounded-md px-1.5 py-0.5",
        step.current && "bg-primary/10",
        step.state === "failed" && "bg-status-failed/[0.08]",
        className,
      )}
    >
      <span
        title={name}
        className={cn(
          "truncate text-[12.5px] leading-5",
          step.current && "font-medium text-foreground",
          step.state === "locked" && !step.current && "text-muted-foreground",
          step.state === "failed" && "font-medium text-status-failed",
          step.state === "waiting_person" && "text-status-waiting",
        )}
      >
        {name}
        <span className="sr-only">: {GATE_LABEL[step.state]}</span>
      </span>
      <Worker step={step} worker={worker} now={now} />
      {step.detail && (
        // In a row, two lines at most, with the full text in its title.
        <span
          className={cn("text-2xs text-muted-foreground", clampNote && "line-clamp-2")}
          title={step.detail}
          data-testid="gate-rail-detail"
        >
          {step.detail}
        </span>
      )}
    </div>
  );
}
