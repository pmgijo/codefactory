import {
  parseVision,
  STUDIO_VISION_READ_MAX,
  type StudioGoalCheck,
  type StudioView,
} from "@codefactory/contracts";
import { Check, CircleHelp, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";

/** Goals of this Markdown that the last check didn't judge, as worded now. */
export function uncheckedGoals(contents: string, check: StudioGoalCheck | null): string[] {
  const seen = new Set(check?.checked);
  return parseVision(contents).goals.filter((g) => !seen.has(g));
}

/**
 * Which goals are too general to compare the code with, what each leaves open, and clearer ones
 * to use instead. It advises: the vision can be saved as it is.
 */
export function GoalCheck({
  projectId,
  view,
  contents,
  onReplace,
}: {
  projectId: string;
  view: StudioView;
  contents: string;
  /** Put clearer goals in place of a general one, in the editor. */
  onReplace: (goal: string, better: string[]) => void;
}) {
  const run = useStudioAction(projectId, (c, id, text: string) =>
    c.studio.checkVisionGoals(id, text),
  );
  const check = view.doc.vision.check;
  const goals = parseVision(contents).goals;
  if (goals.length === 0) return null;
  const checking = check?.status === "checking" || run.isPending;
  const vague = (check?.vague ?? []).filter((v) => goals.includes(v.goal));
  const left = uncheckedGoals(contents, check).length;
  const n = (count: number) => `${count} ${count === 1 ? "goal" : "goals"}`;
  return (
    <section
      aria-label="Goal check"
      className="max-h-[32vh] shrink-0 space-y-2 overflow-y-auto border-b border-border px-5 py-2.5 text-xs scroll-thin"
      data-testid="studio-goal-check"
    >
      {contents.length > STUDIO_VISION_READ_MAX && (
        <p className="text-status-waiting">
          This vision is {contents.length.toLocaleString()} characters. Studio reads the first{" "}
          {STUDIO_VISION_READ_MAX.toLocaleString()}, so move background and policies to Sources.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {checking ? (
          <>
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
            Checking that each goal is clear enough to compare with the code…
          </>
        ) : check?.status === "failed" ? (
          <span className="text-status-failed">Couldn't check the goals. {check.error}</span>
        ) : vague.length > 0 ? (
          <>
            <CircleHelp className="size-3.5 text-status-waiting" />
            <span className="font-medium">
              {n(vague.length)} {vague.length === 1 ? "is" : "are"} too general to check. The gap
              analysis may miss work there.
            </span>
          </>
        ) : left > 0 ? (
          <span className="text-muted-foreground">
            {n(left)} {left === 1 ? "hasn't" : "haven't"} been checked for being too general.
          </span>
        ) : (
          <>
            <Check className="size-3.5 text-status-done" />
            {goals.length === 1 ? "The goal is" : `All ${goals.length} goals are`} clear enough to
            check.
          </>
        )}
        {!checking && left > 0 && (
          <Button size="xs" variant="outline" onClick={() => run.mutate(contents)}>
            {check?.status === "failed" ? "Try again" : "Check the goals"}
          </Button>
        )}
      </div>
      {!checking && vague.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {vague.map((v) => (
            <li key={v.goal} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-2">
              <div className="min-w-64 flex-1 space-y-1">
                <p className="font-medium">{v.goal}</p>
                {v.why && <p className="text-muted-foreground">{v.why}</p>}
                {v.better.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-4">
                    {v.better.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                )}
              </div>
              {v.better.length > 0 && (
                <Button size="xs" variant="outline" onClick={() => onReplace(v.goal, v.better)}>
                  Use {v.better.length === 1 ? "this" : "these"} instead
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
