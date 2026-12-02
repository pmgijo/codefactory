import type { GateTrailStep, PipelineStep } from "@codefactory/contracts";
import { type ReactNode, useState } from "react";
import { useNow } from "@/components/factory-view/hooks";
import { foldsAway } from "@/lib/rail-steps";
import { cn } from "@/lib/utils";
import { FoldedStep } from "./folded-step";
import { GateNode } from "./gate-node";
import { StepText } from "./gate-step";
import type { RailWorker } from "./workers";

/**
 * The gate rail (§10.1): a piece of work's flow drawn as a stepper. Each step is a node whose
 * icon is the state of the gate that lets work leave it, with the step's name, its worker and a
 * note beside it; the line between nodes is solid up to where the work has reached and dashed
 * after. It draws what `gateTrail` returns and knows nothing about where the work comes from, so
 * any view that has a trail can show it. A node whose caller has something to show
 * (`gateDetail`) is a button that opens it. In a column a caller can add a card under each step
 * (`card`) and fold the finished steps to one line each (`fold`).
 */

/**
 * The line between a step and the next: dashed, and filled solid once the work has reached the
 * next step. The fill grows along the line when that happens.
 */
export function Connector({ reached, vertical }: { reached: boolean; vertical: boolean }) {
  return (
    <span
      aria-hidden
      data-testid="gate-rail-line"
      data-reached={reached}
      className={cn(
        "relative flex-1 border-dashed border-border",
        vertical ? "my-0.5 min-h-2 w-0 border-l" : "mx-1 h-0 min-w-3 border-t",
      )}
    >
      <span
        className={cn(
          "absolute bg-muted-foreground/55 motion-safe:transition-[width,height] motion-safe:duration-700 motion-safe:ease-out",
          vertical ? "top-0 -left-px w-px" : "-top-px left-0 h-px",
          vertical ? (reached ? "h-full" : "h-0") : reached ? "w-full" : "w-0",
        )}
      />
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
  card,
  fold,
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
  /** In a column: what a step holds, as a card under its text (nothing for a step without one). */
  card?: (step: GateTrailStep) => ReactNode;
  /**
   * In a column: fold the passed and skipped steps before the current one (`foldsAway`) to one
   * line each, with this summary beside the name; each opens on its own, or all with "Show all".
   */
  fold?: (step: GateTrailStep) => string | null;
}) {
  const now = useNow();
  const vertical = layout === "column";
  const [showAll, setShowAll] = useState(false);
  const [opened, setOpened] = useState<ReadonlySet<PipelineStep>>(new Set());
  const folding = vertical && fold !== undefined;
  const folded = (i: number) => {
    const step = trail[i];
    return (
      folding && !showAll && step !== undefined && !opened.has(step.step) && foldsAway(trail, i)
    );
  };
  const anyFolds = folding && trail.some((_, i) => foldsAway(trail, i));
  const list = (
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
        const text = folded(i) ? (
          <FoldedStep
            step={step}
            name={name}
            summary={fold?.(step) ?? null}
            onOpen={() => setOpened((o) => new Set(o).add(step.step))}
            className={cn(next && "mb-1.5")}
          />
        ) : (
          <div className={cn("min-w-0", vertical && cn("mt-px flex-1", next && "mb-2.5"))}>
            <StepText
              step={step}
              name={name}
              worker={step.sessionId ? workers.get(step.sessionId) : undefined}
              now={now}
              clampNote={!vertical}
              className={vertical ? undefined : "mt-0.5"}
            />
            {vertical && card?.(step)}
          </div>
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
  if (!anyFolds) return list;
  return (
    <div className="space-y-1">
      <div className="flex justify-end">
        <button
          type="button"
          aria-pressed={showAll}
          onClick={() => {
            setShowAll((v) => !v);
            setOpened(new Set());
          }}
          className="rounded text-2xs text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="gate-rail-show-all"
        >
          {showAll ? "Fold finished steps" : "Show all"}
        </button>
      </div>
      {list}
    </div>
  );
}
