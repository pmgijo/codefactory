import { useEffect, useRef } from "react";

/** The shortest time between two re-checks started by coming back to the page. */
export const RECHECK_ON_RETURN_MS = 30_000;

/**
 * Call `recheck` when the person comes back to this browser tab, at most once per
 * `RECHECK_ON_RETURN_MS`. Signing a provider in usually happens in a terminal, so the page
 * catches up when they switch back without needing a click.
 */
export function useRecheckOnReturn(recheck: () => void, busy: boolean): void {
  const last = useRef(Date.now());
  const latest = useRef({ recheck, busy });
  latest.current = { recheck, busy };
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== "visible" || latest.current.busy) return;
      const now = Date.now();
      if (now - last.current < RECHECK_ON_RETURN_MS) return;
      last.current = now;
      latest.current.recheck();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, []);
}
