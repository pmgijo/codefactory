import type { GateState } from "@codefactory/contracts";
import { Check, Loader2, Minus, Slash, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * A step's node on the gate rail: one round icon for the state of the gate that lets work leave
 * the step. With `detail` (what was checked at the gate) the node is a button that opens it.
 */

/** What each gate state is called, for titles and screen readers. */
export const GATE_LABEL: Record<GateState, string> = {
  locked: "Locked",
  working: "Working",
  checking: "Checking",
  waiting_person: "Waiting on a person",
  passed: "Passed",
  passed_assumed: "Passed on an assumption",
  failed: "Failed",
  skipped: "Skipped",
  off: "Off",
};

/** The node's ring and fill, and what sits inside it. */
const LOOK: Record<GateState, { ring: string; icon: ReactNode }> = {
  locked: { ring: "border-muted-foreground/40 bg-background", icon: null },
  working: {
    ring: "border-status-running bg-status-running/10",
    icon: <span className="size-2 rounded-full bg-status-running motion-safe:animate-pulse" />,
  },
  checking: {
    ring: "border-status-running bg-status-running/10 text-status-running",
    icon: <Loader2 className="size-3 motion-safe:animate-spin" strokeWidth={2.5} />,
  },
  waiting_person: {
    ring: "border-status-waiting bg-status-waiting/15",
    icon: <span className="size-2 rounded-full bg-status-waiting motion-safe:animate-pulse" />,
  },
  passed: {
    ring: "border-status-done bg-status-done text-background",
    icon: <Check className="size-3" strokeWidth={3} />,
  },
  passed_assumed: {
    ring: "border-status-waiting bg-status-waiting text-background",
    icon: <Check className="size-3" strokeWidth={3} />,
  },
  failed: {
    ring: "border-status-failed bg-status-failed text-background",
    icon: <X className="size-3" strokeWidth={3} />,
  },
  skipped: {
    ring: "border-dashed border-muted-foreground/60 bg-background text-muted-foreground",
    icon: <Minus className="size-3" strokeWidth={2.5} />,
  },
  off: {
    ring: "border-muted-foreground/60 bg-background text-muted-foreground",
    icon: <Slash className="size-2.5" strokeWidth={2.5} />,
  },
};

function NodeIcon({ state }: { state: GateState }) {
  const look = LOOK[state];
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px]",
        look.ring,
      )}
    >
      {look.icon}
    </span>
  );
}

/** True for a moment after `value` changes (never on the first render), to draw the eye to it. */
function useJustChanged(value: string, forMs = 1600): boolean {
  const first = useRef(value);
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    if (value === first.current) return;
    first.current = value;
    setChanged(true);
    const t = setTimeout(() => setChanged(false), forMs);
    return () => clearTimeout(t);
  }, [value, forMs]);
  return changed;
}

export function GateNode({
  state,
  gate,
  name,
  detail,
}: {
  state: GateState;
  /** What the gate is called, for the title. */
  gate: string;
  /** What the step is called, for the button's label. */
  name: string;
  detail: ReactNode;
}) {
  const label = GATE_LABEL[state];
  const changed = useJustChanged(state);
  return (
    <span
      title={`${gate}: ${label}`}
      data-testid="gate-rail-gate"
      data-state={state}
      data-changed={changed || undefined}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-full",
        // A state that just changed rings the node for a moment.
        "motion-safe:transition-shadow motion-safe:duration-700",
        changed && "motion-safe:ring-4 motion-safe:ring-primary/30",
      )}
    >
      {detail ? (
        <Popover>
          <PopoverTrigger
            aria-label={`${name}: ${label}. Show what was checked`}
            data-testid="gate-rail-gate-open"
            className="flex size-6 items-center justify-center rounded-full outline-none ring-offset-1 ring-offset-background hover:ring-2 hover:ring-ring/40 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <NodeIcon state={state} />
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
        <NodeIcon state={state} />
      )}
    </span>
  );
}
