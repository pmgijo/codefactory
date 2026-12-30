import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Studio's counts, shown one way everywhere: a hairline bar of how it splits up, and one row of small
 * labels with their numbers. A label is also the filter for the list under it.
 */

export type StatTone = "done" | "partial" | "missing" | "ask" | "quiet";

export const TONE: Record<StatTone, { text: string; fill: string; ring: string }> = {
  done: {
    text: "text-status-done",
    fill: "bg-status-done",
    ring: "border-status-done/60 bg-status-done/8",
  },
  partial: {
    text: "text-primary",
    fill: "bg-primary",
    ring: "border-primary/60 bg-primary/8",
  },
  missing: {
    text: "text-status-failed",
    fill: "bg-status-failed",
    ring: "border-status-failed/60 bg-status-failed/8",
  },
  ask: {
    text: "text-status-waiting",
    fill: "bg-status-waiting",
    ring: "border-status-waiting/60 bg-status-waiting/8",
  },
  quiet: {
    text: "text-muted-foreground",
    fill: "bg-status-idle",
    ring: "border-button-edge bg-accent",
  },
};

export interface Stat<K extends string> {
  key: K;
  label: string;
  n: number;
  tone: StatTone;
  icon: LucideIcon;
  /** What the state means, on hover. */
  hint?: string;
  /** Why it is empty, on hover when it holds nothing. */
  empty?: string;
}

/** How the whole splits up, as one bar. */
export function SplitBar({
  parts,
  label,
  className,
}: {
  parts: { key: string; n: number; tone: StatTone }[];
  label: string;
  className?: string;
}) {
  return (
    <div
      role="img"
      aria-label={label}
      className={cn("flex h-1 gap-px overflow-hidden rounded-full bg-muted", className)}
    >
      {parts
        .filter((p) => p.n > 0)
        .map((p) => (
          <span key={p.key} className={TONE[p.tone].fill} style={{ flexGrow: p.n, flexBasis: 0 }} />
        ))}
    </div>
  );
}

/** One small label per state with its number, in a single row; pressing one shows only those. */
export function StatChips<K extends string>({
  stats,
  at,
  onPick,
  label,
}: {
  stats: Stat<K>[];
  at: K | null;
  onPick: (key: K) => void;
  label: string;
}) {
  return (
    <fieldset aria-label={label} className="flex min-w-0 flex-wrap items-center gap-1">
      {stats.map((s) => (
        <button
          key={s.key}
          type="button"
          aria-pressed={at === s.key}
          // An empty filter stays, greyed, so it's clear there is nothing in it rather than gone.
          disabled={s.n === 0 && at !== s.key && s.key !== ("all" as K)}
          title={s.n === 0 && s.empty ? s.empty : s.hint}
          onClick={() => onPick(s.key)}
          className={cn(
            "flex h-6 items-center gap-1.5 rounded-full border border-transparent px-2 text-xs whitespace-nowrap text-muted-foreground transition-colors outline-none enabled:hover:bg-accent enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-45",
            at === s.key && cn("font-medium text-foreground", TONE[s.tone].ring),
          )}
        >
          <s.icon className={cn("size-3 shrink-0", TONE[s.tone].text)} />
          {s.label}
          <span className="font-medium text-foreground tabular-nums">{s.n}</span>
        </button>
      ))}
    </fieldset>
  );
}
