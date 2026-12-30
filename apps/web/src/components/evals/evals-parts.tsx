import { accuracyOf, type EvalRun } from "@codefactory/contracts";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A titled panel of the Evals page. */
export function Panel({
  title,
  aside,
  children,
  className,
  testId,
}: {
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <section
      className={cn("overflow-clip rounded-lg border border-border bg-card", className)}
      data-testid={testId}
    >
      <div className="flex min-h-9 items-center gap-2 border-b border-border bg-muted/50 px-4 py-1.5">
        <h2 className="min-w-0 flex-1 text-xs font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function when(at: string | null): string {
  return at
    ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "";
}

export function version(run: EvalRun): string {
  return `${run.version}${run.commit ? ` · ${run.commit}` : ""}`;
}

export const pct = (n: number | null) => (n === null ? "–" : `${Math.round(n * 100)}%`);

/** A step's share right in a run, or null when it didn't run or too few were judged. */
export function shareOf(run: EvalRun, check: string): number | null {
  const c = run.checks.find((x) => x.check === check);
  return c && !c.skipped ? accuracyOf(c) : null;
}

/**
 * A step's share right over the runs, oldest first, as a small line: a run with too few judged
 * leaves a gap. The last point is marked.
 */
export function Spark({ values }: { values: (number | null)[] }) {
  const w = 72;
  const h = 20;
  const n = values.length;
  if (n < 2 || values.filter((v) => v !== null).length < 2)
    return <span className="inline-block w-[72px]" />;
  const x = (i: number) => (n === 1 ? w / 2 : (i / (n - 1)) * (w - 4) + 2);
  const y = (v: number) => h - 2 - v * (h - 4);
  const segments: string[] = [];
  let open = "";
  values.forEach((v, i) => {
    if (v === null) {
      if (open) segments.push(open);
      open = "";
      return;
    }
    open += `${open ? " L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  if (open) segments.push(open);
  const lastIndex = values.findLastIndex((v) => v !== null);
  const last = values[lastIndex];
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className="inline-block text-primary"
      role="img"
      aria-label={`Share right over ${n} runs: ${values.map((v) => pct(v)).join(", ")}`}
    >
      <line x1="0" x2={w} y1={h - 2} y2={h - 2} className="stroke-border" strokeWidth="1" />
      {segments.map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      ))}
      {last !== null && last !== undefined && (
        <circle cx={x(lastIndex)} cy={y(last)} r="2.2" fill="currentColor" />
      )}
    </svg>
  );
}
