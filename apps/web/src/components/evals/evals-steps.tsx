import { EVAL_MIN_JUDGED, type EvalRun } from "@codefactory/contracts";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { Panel, pct, Spark, shareOf } from "./evals-parts";

/** Each step's share right in the run shown, against the run before it, with its trend. */
export function StepsTable({
  projectId,
  run,
  before,
  history,
}: {
  projectId: string;
  run: EvalRun;
  before: EvalRun | null;
  /** Finished runs up to the one shown, oldest first, for the trend. */
  history: EvalRun[];
}) {
  const retag = useStudioCommand(projectId, (c, id) => c.studio.retagScopes(id), {
    success: "Tagging again in the background. Confirmed tags stay as they are.",
  });
  return (
    <Panel title="Right per step" testId="evals-steps">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-2xs text-muted-foreground">
            <th className="py-1.5 pl-4 font-normal">Step</th>
            <th className="py-1.5 font-normal">Right</th>
            <th className="py-1.5 font-normal">Before</th>
            <th className="py-1.5 font-normal">Trend</th>
            <th className="py-1.5 pr-4 font-normal">Judged</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {run.checks.map((c) => {
            const a = shareOf(run, c.check);
            const b = before ? shareOf(before, c.check) : null;
            const up = a !== null && b !== null ? a - b : null;
            return (
              <tr key={c.check} className="align-middle">
                <td className="py-2 pl-4 font-medium">
                  {c.label}
                  {c.check === "tags" && !c.skipped && (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="ml-2 text-2xs text-muted-foreground"
                      disabled={retag.isPending}
                      title="Tags what you haven't confirmed again, with the rules learned from the evals. Confirmed tags stay; it runs in the background."
                      onClick={retag.mutate}
                    >
                      Tag again
                    </Button>
                  )}
                </td>
                <td className="py-2 tabular-nums">
                  {c.skipped ? (
                    <span className="text-xs text-muted-foreground">{c.skipped}</span>
                  ) : a === null ? (
                    <span
                      className="text-xs text-muted-foreground"
                      title={`Shows once ${EVAL_MIN_JUDGED} are judged right or wrong; unsure ones don't count`}
                    >
                      Not enough judged
                    </span>
                  ) : (
                    <span className="text-base font-semibold">{pct(a)}</span>
                  )}
                  {up !== null && Math.abs(up) >= 0.005 && (
                    <span
                      className={cn(
                        "ml-1.5 text-2xs",
                        up > 0 ? "text-status-done" : "text-status-failed",
                      )}
                    >
                      {up > 0 ? "▲" : "▼"} {Math.round(Math.abs(up) * 100)}
                    </span>
                  )}
                </td>
                <td className="py-2 text-xs text-muted-foreground tabular-nums">{pct(b)}</td>
                <td className="py-2">
                  <Spark values={history.map((r) => shareOf(r, c.check))} />
                </td>
                <td className="py-2 pr-4 text-2xs text-muted-foreground tabular-nums">
                  {c.skipped
                    ? ""
                    : `${c.right} right · ${c.wrong} wrong${c.unsure ? ` · ${c.unsure} unsure` : ""}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}
