import type { EvalRun } from "@codefactory/contracts";
import { cn } from "@/lib/utils";
import { Panel, pct, shareOf, version, when } from "./evals-parts";

/** Every run kept, newest first, with each step's share right; one opens its results. */
export function HistoryPanel({
  runs,
  shown,
  onPick,
}: {
  runs: EvalRun[];
  shown: string | null;
  onPick: (id: string) => void;
}) {
  const done = runs.filter((r) => r.status === "done");
  if (done.length === 0) return null;
  const steps =
    done.find((r) => r.checks.length > 0)?.checks.map((c) => ({ id: c.check, label: c.label })) ??
    [];
  return (
    <Panel title={`Run history: ${done.length}`} testId="evals-history">
      <ul className="divide-y divide-border">
        {done.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => onPick(r.id)}
              aria-current={r.id === shown ? "true" : undefined}
              className={cn(
                "w-full px-4 py-2 text-left hover:bg-accent/50",
                r.id === shown && "bg-accent/60",
              )}
            >
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium">{when(r.finishedAt ?? r.startedAt)}</span>
                <span className="font-mono text-3xs text-muted-foreground">{version(r)}</span>
              </div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-2xs text-muted-foreground tabular-nums">
                {r.gold && r.gold.total > 0 && (
                  <span>
                    Ground truth{" "}
                    <span className="text-foreground">
                      {r.gold.right} of {r.gold.total}
                    </span>
                  </span>
                )}
                {steps
                  .filter((s) => r.checks.some((c) => c.check === s.id))
                  .map((s) => (
                    <span key={s.id}>
                      {s.label} <span className="text-foreground">{pct(shareOf(r, s.id))}</span>
                    </span>
                  ))}
              </div>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
