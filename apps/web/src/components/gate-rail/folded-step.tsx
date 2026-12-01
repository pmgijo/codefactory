import type { GateTrailStep } from "@codefactory/contracts";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { GATE_LABEL } from "./gate-node";

/**
 * A finished step folded to one line in the panel's stepper (gated flows §16.5): its name and a
 * short summary ("3/3 · took 41s"). Its node beside it already shows the state. A click opens it.
 */
export function FoldedStep({
  step,
  name,
  summary,
  onOpen,
  className,
}: {
  step: GateTrailStep;
  name: string;
  summary: string | null;
  onOpen: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={false}
      onClick={onOpen}
      data-testid="gate-rail-folded"
      title={summary ? `${name}: ${summary}` : name}
      className={cn(
        "group -mx-1.5 flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left text-[12.5px] text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <span className="shrink-0 text-foreground/80">{name}</span>
      <span className="sr-only">: {GATE_LABEL[step.state]}</span>
      {summary && <span className="min-w-0 truncate text-2xs tabular-nums">{summary}</span>}
      <ChevronRight
        aria-hidden
        className="ml-auto size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      />
    </button>
  );
}
