import { useContextFill } from "@/components/workbench/context-window";
import { cn } from "@/lib/utils";
import { useLayoutStore } from "@/stores/layout";

/**
 * How full the session's context window is, in its top bar: a small bar and a percentage that
 * open the Context tab (§12.6). Shown only once the provider has reported it, and it turns
 * amber past 80% and red past 95%, when the conversation is about to be compacted.
 */
export function ContextMeter({ sessionId, className }: { sessionId: string; className?: string }) {
  const { pct, used, size } = useContextFill(sessionId);
  const openTab = useLayoutStore((s) => s.openRightTab);
  if (pct === null) return null;
  const rounded = Math.round(pct);
  return (
    <button
      type="button"
      onClick={() => openTab("context")}
      title={`Context window: ${used?.toLocaleString("en-US")} of ${size?.toLocaleString("en-US")} tokens. Open the Context tab.`}
      aria-label={`Context window ${rounded}% full. Open the Context tab.`}
      data-testid="context-meter"
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-md border border-border/80 px-2 text-2xs text-muted-foreground tabular-nums transition-colors hover:border-primary/40 hover:text-foreground",
        className,
      )}
    >
      Context
      <span className="h-1 w-9 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span
          className={cn(
            "block h-full rounded-full",
            pct >= 95 ? "bg-status-failed" : pct >= 80 ? "bg-status-waiting" : "bg-primary",
          )}
          style={{ width: `${pct}%` }}
        />
      </span>
      {rounded}%
    </button>
  );
}
