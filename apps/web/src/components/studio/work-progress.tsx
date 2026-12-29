import type { StudioProgress } from "@codefactory/contracts";
import { Loader2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * How everything in Product Studio that takes a while shows it is at work, so slow never looks
 * like stuck: `Working` for one agent answer (what it does and for how long), `Bar` for a real
 * count, and `Heartbeat` for longer work (when it last got further). None of them guesses: a bar
 * is only shown for something counted.
 */

/** Two tries of six minutes each (`askJson` on the server), and a minute on top. */
const STUCK_SECS = 13 * 60;
/** From here on it says that a wait is normal. */
const SLOW_SECS = 60;

/** The time now, ticking each second while `on`. */
function useNow(on = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

const secsSince = (iso: string, now: number) =>
  Math.max(0, Math.round((now - Date.parse(iso)) / 1_000));

const clock = (secs: number) => {
  const mmss = `${Math.floor(secs / 60) % 60}:${String(secs % 60).padStart(2, "0")}`;
  return secs < 3_600 ? mmss : `${Math.floor(secs / 3_600)}:${mmss.padStart(5, "0")}`;
};

/** How long something has been at it, as m:ss; or how long it took, once it ended. */
export function Elapsed({
  since,
  until,
  className,
}: {
  since: string;
  until?: string;
  className?: string;
}) {
  const ticking = useNow(!until);
  const now = until ? Date.parse(until) : ticking;
  return <span className={cn("tabular-nums", className)}>{clock(secsSince(since, now))}</span>;
}

export const share = (p: StudioProgress | null | undefined) =>
  p && p.total > 0 ? Math.min(1, p.done / p.total) : 0;

/** How far a step has got, as its line from the server says it ("22 of 68 done"). */
export function stepProgress(step: string | null | undefined): StudioProgress | null {
  const m = /(\d[\d,]*) of (\d[\d,]*)/.exec(step ?? "");
  if (!m) return null;
  const [done, total] = [m[1], m[2]].map((n) => Number(n?.replaceAll(",", "")));
  return done === undefined || !total ? null : { done, total };
}

/**
 * How far the work is, filling with its real count, with a light moving along it for as long as
 * it runs. Without a count (`at` null) only the light moves: no made-up percentage.
 */
export function Bar({
  at,
  label,
  className,
}: {
  at: number | null;
  label: string;
  className?: string;
}) {
  const pct = at === null ? undefined : Math.round(at * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn("relative h-1.5 overflow-hidden rounded-full bg-muted", className)}
    >
      {pct !== undefined && (
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      )}
      <div
        aria-hidden="true"
        className={cn(
          "absolute inset-y-0 left-0 w-1/3 animate-progress-sweep rounded-full bg-linear-to-r from-transparent to-transparent",
          pct === undefined ? "via-primary" : "via-foreground/35",
        )}
      />
    </div>
  );
}

/** One agent answer on its way: what it is doing and for how long. */
export function Working({
  children,
  since,
  className,
}: {
  children: ReactNode;
  /** When it started; null until the server says. */
  since: string | null | undefined;
  className?: string;
}) {
  const now = useNow();
  const secs = since ? secsSince(since, now) : 0;
  return (
    <div
      className={cn("flex min-w-0 items-start gap-2 text-xs text-muted-foreground", className)}
      data-testid="studio-working"
    >
      <Loader2 className="mt-px size-3.5 shrink-0 animate-spin text-status-running" aria-hidden />
      <div className="min-w-0">
        {children}
        {since && <span className="tabular-nums"> · {clock(secs)}</span>}
        {secs >= STUCK_SECS ? (
          <span className="text-status-waiting">
            {" "}
            · Longer than it should take, so it may be stuck.
          </span>
        ) : (
          secs >= SLOW_SECS && " · This can take a few minutes."
        )}
        <Bar at={null} label="Working" className="mt-1.5 h-1 w-48 max-w-full" />
      </div>
    </div>
  );
}

/** When longer work last got further, and since when it runs; says so when it has gone quiet. */
export function Heartbeat({
  updatedAt,
  since,
  what = "this step",
  stuck = "It may be stuck.",
  className,
}: {
  updatedAt: string;
  since?: string | null;
  /** What `since` times. */
  what?: string;
  /** What to do when nothing has come for longer than an answer may take. */
  stuck?: string;
  className?: string;
}) {
  const now = useNow();
  const quiet = secsSince(updatedAt, now);
  if (quiet >= STUCK_SECS)
    return (
      <p className={cn("text-2xs text-status-waiting tabular-nums", className)}>
        Nothing new for {clock(quiet)}, longer than an agent's answer may take. {stuck}
      </p>
    );
  return (
    <p className={cn("text-2xs text-muted-foreground tabular-nums", className)}>
      Working: last update {quiet < 5 ? "just now" : `${clock(quiet)} ago`}
      {since && `, ${what} ${clock(secsSince(since, now))}`}.
      {quiet >= SLOW_SECS && " One answer can take a few minutes; a failed one is tried again."}
    </p>
  );
}
