import type { GateState, GateTrailStep, PipelineStep, WorkerRole } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ProviderMark } from "@/components/common/bits";
import { useNow } from "@/components/factory-view/hooks";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ageShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { RailWorker } from "./workers";

/**
 * The gate rail (§10.1): a piece of work's flow, the worker under each step and the gate
 * between steps. It draws what `gateTrail` returns and knows nothing about where the work
 * comes from, so any view that has a trail can show it. A gate whose caller has something to
 * show (`gateDetail`) is a button that opens it.
 */

const GATE: Record<GateState, { glyph: string; label: string; className: string }> = {
  locked: { glyph: "○", label: "Locked", className: "text-muted-foreground/70" },
  working: { glyph: "●", label: "Working", className: "text-status-running" },
  checking: { glyph: "◔", label: "Checking", className: "text-status-running" },
  waiting_person: { glyph: "◇", label: "Waiting on a person", className: "text-status-waiting" },
  passed: { glyph: "✓", label: "Passed", className: "text-status-done" },
  passed_assumed: {
    glyph: "◐",
    label: "Passed on an assumption",
    className: "text-status-waiting",
  },
  failed: { glyph: "✗", label: "Failed", className: "text-status-failed" },
  skipped: { glyph: "–", label: "Skipped", className: "text-muted-foreground" },
  off: { glyph: "⊘", label: "Off", className: "text-muted-foreground" },
};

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
      <span className="text-2xs text-muted-foreground" data-testid="gate-rail-worker">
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
      className="inline-flex max-w-full items-center gap-1 text-2xs text-primary hover:underline"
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
 * The gate between a step and the next: the state of the step it lets work leave. With `detail`
 * (what was checked at the gate) the mark is a button that opens it.
 */
function GateMark({
  step,
  name,
  vertical,
  detail,
}: {
  step: GateTrailStep;
  /** What the step is called, for the button's label. */
  name: string;
  vertical: boolean;
  detail: ReactNode;
}) {
  const gate = GATE[step.state];
  const glyph = (
    <span className={cn("px-1 text-[11px] leading-none", gate.className)}>{gate.glyph}</span>
  );
  return (
    <span
      title={`${step.gate}: ${gate.label}`}
      data-testid="gate-rail-gate"
      data-state={step.state}
      className={cn(
        "flex shrink-0 items-center",
        vertical ? "h-5 w-7 justify-center" : "mt-1 h-4 min-w-10 flex-1",
      )}
    >
      {!vertical && <span aria-hidden className="h-px flex-1 bg-border" />}
      {detail ? (
        <Popover>
          <PopoverTrigger
            aria-label={`${name}: ${gate.label}. Show what was checked`}
            data-testid="gate-rail-gate-open"
            className="rounded-full py-0.5 ring-1 ring-border outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            {glyph}
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="max-h-[70vh] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto scroll-thin p-3"
            data-testid="gate-rail-gate-detail"
          >
            {detail}
          </PopoverContent>
        </Popover>
      ) : (
        <span aria-hidden>{glyph}</span>
      )}
      {!vertical && <span aria-hidden className="h-px flex-1 bg-border" />}
    </span>
  );
}

export function GateRail({
  trail,
  label,
  workers,
  layout = "row",
  className,
  gateDetail,
}: {
  /** The work's steps with their gate states (`gateTrail`). */
  trail: readonly GateTrailStep[];
  /** What a step is called for this work. */
  label: (step: PipelineStep) => string;
  /** What is known about the sessions the trail names, by session id. */
  workers: ReadonlyMap<string, RailWorker>;
  /** `row`: left to right. `column`: top to bottom, for a narrow panel. */
  layout?: "row" | "column";
  className?: string;
  /**
   * What was checked at a step's gate, when there is something to show: its mark then opens it.
   * Null for a gate with nothing behind it.
   */
  gateDetail?: (step: GateTrailStep) => ReactNode;
}) {
  const now = useNow();
  const vertical = layout === "column";
  return (
    <ol
      aria-label="Steps and gates"
      data-testid="gate-rail"
      className={cn(
        "flex",
        vertical ? "flex-col" : "items-start overflow-x-auto scroll-thin pb-1",
        className,
      )}
    >
      {trail.map((step, i) => {
        const last = i === trail.length - 1;
        return (
          <li
            key={step.step}
            data-step={step.step}
            data-state={step.state}
            aria-current={step.current ? "step" : undefined}
            className={cn("flex min-w-0", vertical ? "flex-col" : !last && "flex-1")}
          >
            <div
              className={cn(
                "flex min-w-0 flex-col gap-0.5 rounded-md px-2 py-1",
                // In a row a step keeps its width but never reaches into the next one: its note
                // wraps to two lines within it, and the full text is in its title.
                !vertical && "max-w-[13rem] shrink-0",
                step.current && "bg-primary/10",
                step.state === "failed" && "bg-status-failed/[0.08]",
              )}
            >
              <span
                className={cn(
                  "text-[12.5px] whitespace-nowrap",
                  step.current && "font-medium text-foreground",
                  step.state === "locked" && !step.current && "text-muted-foreground",
                  step.state === "failed" && "font-medium text-status-failed",
                  step.state === "waiting_person" && "text-status-waiting",
                )}
              >
                {label(step.step)}
                <span className="sr-only">: {GATE[step.state].label}</span>
              </span>
              <Worker
                step={step}
                worker={step.sessionId ? workers.get(step.sessionId) : undefined}
                now={now}
              />
              {step.detail && (
                <span
                  className={cn("text-2xs text-muted-foreground", !vertical && "line-clamp-2")}
                  title={typeof step.detail === "string" ? step.detail : undefined}
                  data-testid="gate-rail-detail"
                >
                  {step.detail}
                </span>
              )}
            </div>
            {!last && (
              <GateMark
                step={step}
                name={label(step.step)}
                vertical={vertical}
                detail={gateDetail?.(step) ?? null}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
