import { type ReactNode, useEffect, useState } from "react";

/**
 * Draws its children only after the page around it has painted, with a light placeholder until
 * then. A tab that holds a large map then opens at once, and the map fills in a moment later
 * instead of freezing the page while it is worked out.
 */
export function AfterPaint({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => setReady(true), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
    };
  }, []);
  if (ready) return <>{children}</>;
  return (
    <div className="space-y-3 px-5 py-4" aria-busy="true" data-testid="studio-after-paint">
      <div className="h-4 w-48 animate-pulse rounded bg-muted/60" />
      <div className="h-80 animate-pulse rounded-lg bg-muted/40" />
    </div>
  );
}
