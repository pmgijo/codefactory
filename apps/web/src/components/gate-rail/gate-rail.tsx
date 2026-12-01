import type { GateTrailStep, PipelineStep } from "@codefactory/contracts";
import type { ReactNode } from "react";
import { useNow } from "@/components/factory-view/hooks";
import { cn } from "@/lib/utils";
import { GateNode } from "./gate-node";
import { StepText } from "./gate-step";
import type { RailWorker } from "./workers";

/**
 * The gate rail (§10.1): a piece of work's flow drawn as a stepper. Each step is a node whose
 * icon is the state of the gate that lets work leave it, with the step's name, its worker and a
 * note beside it; the line between nodes is solid up to where the work has reached and dashed
 * after. It draws what `gateTrail` returns and knows nothing about where the work comes from, so
 * any view that has a trail can show it. A node whose caller has something to show
 * (`gateDetail`) is a button that opens it.
 */

/** The line between a step and the next: solid once the work has reached the next step. */
function Connector({ reached, vertical }: { reached: boolean; vertical: boolean }) {
  return (
    <span
      aria-hidden
      data-testid="gate-rail-line"
      data-reached={reached}
      className={cn(
        vertical ? "my-0.5 min-h-2 w-0 flex-1 border-l" : "mx-1 h-0 min-w-3 flex-1 border-t",
        reached ? "border-muted-foreground/50" : "border-dashed border-border",
      )}
    />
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
   * What was checked at a step's gate, when there is something to show: its node then opens it.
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
      data-layout={layout}
      className={cn(
        vertical
          ? "flex flex-col"
          : // Every step gets the same width, so the nodes are evenly spaced and the labels line
            // up; below that width the rail scrolls inside itself.
            "grid auto-cols-[minmax(7rem,1fr)] grid-flow-col overflow-x-auto scroll-thin px-1.5 pb-1",
        className,
      )}
    >
      {trail.map((step, i) => {
        const next = trail[i + 1];
        const name = label(step.step);
        const node = (
          <GateNode
            state={step.state}
            gate={step.gate}
            name={name}
            detail={gateDetail?.(step) ?? null}
          />
        );
        const line = next ? (
          <Connector reached={next.state !== "locked"} vertical={vertical} />
        ) : null;
        const text = (
          <StepText
            step={step}
            name={name}
            worker={step.sessionId ? workers.get(step.sessionId) : undefined}
            now={now}
            clampNote={!vertical}
            className={vertical ? cn("mt-px flex-1", next && "mb-2.5") : "mt-0.5"}
          />
        );
        return (
          <li
            key={step.step}
            data-step={step.step}
            data-state={step.state}
            aria-current={step.current ? "step" : undefined}
            className={cn("flex min-w-0", vertical ? "gap-2" : "flex-col")}
          >
            {vertical ? (
              <>
                <div className="flex w-6 shrink-0 flex-col items-center">
                  {node}
                  {line}
                </div>
                {text}
              </>
            ) : (
              <>
                {/* The node and the line on to the next one; the text starts under the icon. */}
                <div className="-ml-[3px] flex items-center">
                  {node}
                  {line}
                </div>
                <div className="mr-2 max-w-[13rem] min-w-0">{text}</div>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}
