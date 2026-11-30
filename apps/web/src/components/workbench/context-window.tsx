import type { Session } from "@codefactory/contracts";
import { FoldVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ReviewCostText, SessionCostText } from "@/components/usage/session-cost";
import { useCompactSession } from "@/lib/compact-session";
import { compact } from "@/lib/format";
import { useTranscriptsStore } from "@/stores/transcripts";

/** How full the context window is, from what the provider last reported; `pct` null when it hasn't. */
export function useContextFill(sessionId: string): {
  used: number | undefined;
  size: number | undefined;
  pct: number | null;
} {
  const usage = useTranscriptsStore((s) => s.byId[sessionId]?.usage ?? null);
  const used = usage?.contextTokens;
  const size = usage?.contextWindow;
  const pct = used !== undefined && size ? Math.min(100, (used / size) * 100) : null;
  return { used, size, pct };
}

/**
 * "Compact now": the provider summarizes the conversation to free up context, as a turn of its
 * own. Shown only where the provider can (`capabilities.compact`); disabled with the reason while
 * it can't run.
 */
function CompactNow({ session }: { session: Session }) {
  const action = useCompactSession(session);
  if (!action.supported) return null;
  return (
    <Button
      size="xs"
      variant="ghost"
      className="-my-1 text-muted-foreground"
      onClick={action.compact}
      disabled={action.blocked !== null}
      title={
        action.blocked ??
        "Summarize the conversation to free up context. The agent keeps a summary of the work so far."
      }
      data-testid="compact-now"
    >
      <FoldVertical /> {action.pending ? "Compacting…" : "Compact now"}
    </Button>
  );
}

/**
 * How full the context window is, as the provider last reported it in this view, and the
 * session's cost from the usage ledger. A figure that wasn't reported shows as "—" (§12.6).
 */
export function ContextWindow({ session }: { session: Session }) {
  const { used, size, pct } = useContextFill(session.id);
  const reading =
    used === undefined && size === undefined
      ? "—"
      : `${used !== undefined ? compact(used) : "—"} / ${size ? compact(size) : "—"} tokens`;
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
          Context window
        </h3>
        <CompactNow session={session} />
      </div>
      {pct !== null && (
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
      )}
      <div className="flex justify-between gap-3 text-2xs text-muted-foreground tabular-nums">
        <span title={pct === null ? "Not reported by the provider yet" : undefined}>{reading}</span>
        <SessionCostText sessionId={session.id} />
      </div>
      <div className="flex justify-end text-2xs text-muted-foreground tabular-nums empty:hidden">
        <ReviewCostText sessionId={session.id} />
      </div>
    </section>
  );
}
