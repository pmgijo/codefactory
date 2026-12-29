import {
  parseVision,
  STUDIO_VISION_READ_MAX,
  type StudioGoalCheck,
  type StudioView,
} from "@codefactory/contracts";
import { Check, CircleHelp, Quote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { Working } from "./work-progress";

/** Goals of this Markdown that the last check didn't judge, as worded now. */
export function uncheckedGoals(contents: string, check: StudioGoalCheck | null): string[] {
  const seen = new Set(check?.checked);
  return parseVision(contents).goals.filter((g) => !seen.has(g));
}

/** One goal with what is wrong with it, and clearer or closer goals to put in its place. */
function GoalNote({
  goal,
  said,
  why,
  better,
  onReplace,
}: {
  goal: string;
  said?: string;
  why: string;
  better: string[];
  onReplace: (goal: string, better: string[]) => void;
}) {
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 py-2">
      <div className="min-w-64 flex-1 space-y-1">
        <p className="font-medium">{goal}</p>
        {said && <p>You said: “{said}”</p>}
        {why && <p className="text-muted-foreground">{why}</p>}
        {better.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-4">
            {better.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        )}
      </div>
      {better.length > 0 && (
        <Button size="xs" variant="outline" onClick={() => onReplace(goal, better)}>
          Use {better.length === 1 ? "this" : "these"} instead
        </Button>
      )}
    </li>
  );
}

/**
 * Before a draft is saved, which goals say something the person didn't. Then which goals are too general to compare the code with, what each leaves open, and clearer ones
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
  // Saving the draft is the approval, so what it changed is only asked about until then.
  const draft = view.doc.vision.draft?.status === "ready";
  const changed = draft ? (check?.changed ?? []).filter((c) => goals.includes(c.goal)) : [];
  const vague = (check?.vague ?? []).filter(
    (v) => goals.includes(v.goal) && !changed.some((c) => c.goal === v.goal),
  );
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
      {!checking && changed.length > 0 && (
        <div data-testid="studio-goals-changed">
          <p className="flex items-center gap-2 font-medium">
            <Quote className="size-3.5 text-status-waiting" />
            {n(changed.length)} may not say what you meant. Check{" "}
            {changed.length === 1 ? "it" : "them"} before you save.
          </p>
          <ul className="mt-2 divide-y divide-border border-y border-border">
            {changed.map((c) => (
              <GoalNote key={c.goal} {...c} onReplace={onReplace} />
            ))}
          </ul>
        </div>
      )}
      {draft && check?.status === "done" && check.changed === null && (
        <p className="text-status-waiting">
          The draft couldn't be compared with what you said, so read its goals before you save.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {checking ? (
          <Working since={check?.status === "checking" ? check.at : null}>
            {draft
              ? "Checking the goals against what you said, and that each is clear enough"
              : "Checking that each goal is clear enough to compare with the code"}
          </Working>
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
            <GoalNote key={v.goal} {...v} onReplace={onReplace} />
          ))}
        </ul>
      )}
    </section>
  );
}
