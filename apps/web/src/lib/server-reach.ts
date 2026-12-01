import { useEffect, useReducer } from "react";
import { useConnectionStore } from "@/stores/connection";

/** Whether the UI reaches the CodeFactory server right now. */
export type ServerReach = "online" | "connecting" | "offline";

/**
 * How long the UI says "Connecting…" before it says the server can't be reached, so a normal
 * load or a quick server restart never flashes the warning.
 */
export const OFFLINE_GRACE_MS = 4000;

/** The reach for a socket state, the time it stopped being open and the time now. */
export function serverReach(open: boolean, lostAt: number | null, now: number): ServerReach {
  if (open) return "online";
  if (lostAt !== null && now - lostAt < OFFLINE_GRACE_MS) return "connecting";
  return "offline";
}

/**
 * The same connection the top bar's "Connecting…" reads (`useConnectionStore().socket`), with a
 * grace period: "connecting" for the first few seconds without the server, then "offline".
 * Re-renders when the grace period ends.
 */
export function useServerReach(): ServerReach {
  const open = useConnectionStore((s) => s.socket === "open");
  const lostAt = useConnectionStore((s) => s.lostAt);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (open || lostAt === null) return;
    const left = lostAt + OFFLINE_GRACE_MS - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(tick, left + 10);
    return () => clearTimeout(timer);
  }, [open, lostAt]);
  return serverReach(open, lostAt, Date.now());
}
