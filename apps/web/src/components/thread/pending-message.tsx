import { Loader2, Paperclip } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TimelineRow } from "@/lib/transcript/timeline";
import { usePendingSends } from "@/stores/pending-sends";

/** After this long, the label says why it may take a while. */
const SLOW_MS = 2_000;

/** The key of the last user message in the transcript: a new one is the pending one arriving. */
export function lastUserKey(rows: readonly TimelineRow[]): string | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row?.type === "user") return row.key;
  }
  return null;
}

/**
 * The message you just sent, at the end of the transcript until the agent records it (§13).
 * Faded, with "Sending…"; after a couple of seconds it adds that the agent may be starting again
 * (it is closed after sitting idle, and starting it takes a few seconds). It goes when a new user
 * message appears below the last one there was, or when the composer clears it (the send failed,
 * queued or steered).
 */
export function PendingMessage({
  sessionId,
  rows,
  onShow,
}: {
  sessionId: string;
  rows: readonly TimelineRow[];
  /** Called when a pending message appears, to scroll it into view. */
  onShow: () => void;
}) {
  const pending = usePendingSends((s) => s.pending[sessionId]);
  const clear = usePendingSends((s) => s.clear);
  const last = lastUserKey(rows);
  // The last user message when this send started: a different one is the send arriving.
  const baseline = useRef<{ id: string; last: string | null } | null>(null);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!pending) {
      baseline.current = null;
      return;
    }
    if (baseline.current?.id !== pending.id) {
      baseline.current = { id: pending.id, last };
      return;
    }
    if (last !== baseline.current.last) clear(sessionId, pending.id);
  }, [pending, last, sessionId, clear]);

  const pendingId = pending?.id;
  const pendingAt = pending?.at;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per pending send.
  useEffect(() => {
    setSlow(false);
    if (pendingId === undefined || pendingAt === undefined) return;
    onShow();
    const t = setTimeout(() => setSlow(true), Math.max(0, SLOW_MS - (Date.now() - pendingAt)));
    return () => clearTimeout(t);
  }, [pendingId]);

  if (!pending) return null;
  return (
    <div
      className="flex flex-col items-end gap-1.5 pb-4 opacity-60"
      data-testid="pending-message"
      aria-live="polite"
    >
      {pending.attachments > 0 && (
        <span className="flex items-center gap-1 text-3xs text-muted-foreground">
          <Paperclip className="size-3" />
          {pending.attachments === 1 ? "1 attachment" : `${pending.attachments} attachments`}
        </span>
      )}
      {pending.text && (
        <div className="chat-bubble max-w-[var(--chat-bubble,80%)] rounded-2xl rounded-br-md bg-message px-3.5 py-2 text-[14px] leading-relaxed whitespace-pre-wrap text-foreground">
          {pending.text}
        </div>
      )}
      <span className="flex items-center gap-1 text-3xs text-muted-foreground">
        <Loader2 className="size-3 motion-safe:animate-spin" />
        {slow ? "Sending… starting the agent can take a few seconds" : "Sending…"}
      </span>
    </div>
  );
}
