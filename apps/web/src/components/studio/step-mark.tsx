import { Check, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type StepState = "done" | "now" | "todo" | "failed";

/**
 * The one way Studio marks a step: its number in a small circle, ticked once done, turning while
 * it runs, crossed when it failed. The path bar and the synthesis stages both use it.
 */
export function StepMark({ n, state }: { n: number; state: StepState }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-full border text-[10px] leading-none font-medium tabular-nums",
        state === "todo" && "border-border text-muted-foreground",
        state === "now" && "border-transparent text-status-running",
        state === "done" && "border-transparent bg-status-done/15 text-status-done",
        state === "failed" && "border-transparent bg-status-failed/15 text-status-failed",
      )}
    >
      {state === "done" ? (
        <Check className="size-2.5" strokeWidth={3} />
      ) : state === "now" ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : state === "failed" ? (
        <X className="size-2.5" strokeWidth={3} />
      ) : (
        n
      )}
    </span>
  );
}
