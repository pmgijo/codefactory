import type { GateTrailStep, PipelineStep } from "@codefactory/contracts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useNow } from "@/components/factory-view/hooks";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { GATE_LABEL, GateNode } from "./gate-node";
import { Connector } from "./gate-rail";
import { StepText } from "./gate-step";
import type { RailWorker } from "./workers";

/**
 * The gate rail as one compact row for a side panel: each step is its node and its name, left
 * to right, with the line between them. What a step holds (its worker, its note and its card)
 * shows on hover, on focus or on a tap, in a card under the step, so the row stays one line
 * however much each step has to say. A node with something behind its gate still opens it.
 */

/** How long the pointer may be away (moving from the step to its card) before the card closes. */
const CLOSE_DELAY_MS = 150;
/** How long the pointer rests on a step before its card opens, so passing over the row doesn't. */
const OPEN_DELAY_MS = 120;

function Step({
  step,
  name,
  last,
  reached,
  worker,
  now,
  detail,
  card,
}: {
  step: GateTrailStep;
  name: string;
  last: boolean;
  /** The work has reached the next step: the line on to it is solid. */
  reached: boolean;
  worker: RailWorker | undefined;
  now: number;
  detail: ReactNode;
  card: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const later = (next: boolean, ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(next), ms);
  };
  // Hover opens it after a moment; leaving the step and its card closes it.
  const hover = {
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse") later(true, open ? 0 : OPEN_DELAY_MS);
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse") later(false, CLOSE_DELAY_MS);
    },
  };
  return (
    <li
      data-step={step.step}
      data-state={step.state}
      aria-current={step.current ? "step" : undefined}
      className={cn("flex min-w-0 flex-col", last ? "shrink-0" : "flex-1")}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <div {...hover} className="flex min-w-0 flex-col">
            <div className="-ml-[3px] flex items-center">
              <GateNode state={step.state} gate={step.gate} name={name} detail={detail} />
              {!last && <Connector reached={reached} vertical={false} />}
            </div>
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${name}: ${GATE_LABEL[step.state]}. Show this step`}
              onClick={() => setOpen((o) => !o)}
              data-testid="gate-rail-step-name"
              className={cn(
                "-ml-1 mr-1 max-w-full self-start truncate rounded px-1 text-left text-2xs leading-5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                step.current
                  ? "bg-primary/10 font-medium text-foreground"
                  : "text-muted-foreground",
                step.state === "failed" && "font-medium text-status-failed",
                step.state === "waiting_person" && "text-status-waiting",
              )}
            >
              {name}
            </button>
          </div>
        </PopoverAnchor>
        <PopoverContent
          {...hover}
          align="start"
          // Opened by the pointer, it leaves the focus where it was.
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="w-[min(22rem,calc(100vw-2rem))] gap-2 p-3 text-[13px]"
          data-testid="gate-rail-step-card"
        >
          <StepText step={step} name={name} worker={worker} now={now} clampNote={false} />
          {card}
        </PopoverContent>
      </Popover>
    </li>
  );
}

export function GateStepRow({
  trail,
  label,
  workers,
  gateDetail,
  card,
  className,
}: {
  /** The work's steps with their gate states (`gateTrail`). */
  trail: readonly GateTrailStep[];
  /** What a step is called for this work. */
  label: (step: PipelineStep) => string;
  /** What is known about the sessions the trail names, by session id. */
  workers: ReadonlyMap<string, RailWorker>;
  /** What was checked at a step's gate, when there is something: its node opens it. */
  gateDetail?: (step: GateTrailStep) => ReactNode;
  /** What a step holds, shown in its card under the note (nothing for a step without one). */
  card?: (step: GateTrailStep) => ReactNode;
  className?: string;
}) {
  const now = useNow();
  return (
    <ol
      aria-label="Steps and gates"
      data-testid="gate-rail"
      data-layout="steps"
      className={cn("flex min-w-0 items-start px-1.5", className)}
    >
      {trail.map((step, i) => {
        const next = trail[i + 1];
        return (
          <Step
            key={step.step}
            step={step}
            name={label(step.step)}
            last={!next}
            reached={next ? next.state !== "locked" : false}
            worker={step.sessionId ? workers.get(step.sessionId) : undefined}
            now={now}
            detail={gateDetail?.(step) ?? null}
            card={card?.(step) ?? null}
          />
        );
      })}
    </ol>
  );
}
