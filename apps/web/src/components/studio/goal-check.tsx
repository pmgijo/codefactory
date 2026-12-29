import {
  parseVision,
  type StudioGoalCheck,
  type StudioView,
  visionForReading,
} from "@codefactory/contracts";
import { Check, ChevronRight, CircleHelp } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { Working } from "./work-progress";

/** Goals of this Markdown that the last check didn't judge, as worded now. */
export function uncheckedGoals(contents: string, check: StudioGoalCheck | null): string[] {
  const seen = new Set(check?.checked);
  return parseVision(contents).goals.filter((g) => !seen.has(g));
}

/** A goal's first sentence, short enough for one row. */
function short(goal: string): string {
  const plain = goal.replace(/\*\*/g, "");
  const first = /^(.{20,160}?[.;:])\s/.exec(plain)?.[1] ?? plain;
  return first.replace(/[.;:]$/, "");
}

type Note = { why: string; better: string[]; said?: string };
type State = "changed" | "vague" | "ok" | "unchecked";

const CHIP: Record<State, { label: string; className: string }> = {
  changed: { label: "Check the wording", className: "bg-status-waiting/15 text-status-waiting" },
  vague: { label: "Too general", className: "bg-status-waiting/15 text-status-waiting" },
  ok: { label: "Checkable", className: "bg-status-done/15 text-status-done" },
  unchecked: { label: "Not checked", className: "bg-muted text-muted-foreground" },
};

/** One goal as a row: its gist and a chip; open, what is wrong with it and goals to use instead. */
function GoalRow({
  index,
  goal,
  state,
  note,
  open,
  onToggle,
  onReplace,
}: {
  index: number;
  goal: string;
  state: State;
  note?: Note;
  open: boolean;
  onToggle: () => void;
  onReplace: (goal: string, better: string[]) => void;
}) {
  const chip = CHIP[state];
  const better = note?.better ?? [];
  return (
    <li data-testid="studio-goal-row">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-5 py-1.5 text-left hover:bg-accent/40"
        title={goal}
      >
        <span className="w-4 shrink-0 text-right text-2xs text-muted-foreground tabular-nums">
          {index + 1}
        </span>
        <span className="min-w-0 flex-1 truncate">{short(goal)}</span>
        <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-2xs font-medium", chip.className)}>
          {chip.label}
        </span>
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
      </button>
      {open && (
        <div className="space-y-2 pr-5 pb-3 pl-12">
          <p className="text-muted-foreground">{goal}</p>
          {note?.said && <p>You said: “{note.said}”</p>}
          {note?.why && (
            <p>
              <span className="font-medium">
                {state === "changed" ? "What's different: " : "Why a test can't prove it: "}
              </span>
              {note.why}
            </p>
          )}
          {better.length > 0 && (
            <div className="space-y-1.5 rounded-md border border-border bg-card px-3 py-2">
              <p className="text-2xs font-medium text-muted-foreground">
                {better.length === 1 ? "A goal a test can prove" : "Goals a test can prove"}
              </p>
              <ul className="list-disc space-y-0.5 pl-4">
                {better.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
              <Button size="xs" variant="outline" onClick={() => onReplace(goal, better)}>
                Use {better.length === 1 ? "this" : "these"} instead
              </Button>
            </div>
          )}
          {state === "ok" && (
            <p className="text-muted-foreground">A test can tell whether this is met.</p>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * The vision's goals, which the gap analysis compares the code with, as one compact list: a row
 * per goal with a chip (checkable, too general, not checked, or a draft's goal that may not say
 * what the person meant). A row opens to why and to goals a test can prove, with Use these
 * instead; Use all suggestions takes every one. Above it, one line of status, and which sections
 * weren't read in full when the file is long. It advises: nothing changes until Use is pressed.
 */
export function GoalCheck({
  projectId,
  view,
  contents,
  onReplace,
  onReplaceAll,
  fill = false,
}: {
  projectId: string;
  view: StudioView;
  contents: string;
  /** Put clearer goals in place of a general one, in the editor. */
  onReplace: (goal: string, better: string[]) => void;
  /** Put every suggestion in place at once. */
  onReplaceAll?: (all: { goal: string; better: string[] }[]) => void;
  /** Take the room left on the page, rather than a share of it. */
  fill?: boolean;
}) {
  const run = useStudioAction(projectId, (c, id, text: string) =>
    c.studio.checkVisionGoals(id, text),
  );
  const [opened, setOpened] = useState<string | null | undefined>(undefined);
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
  const seen = new Set(check?.checked);
  const stateOf = (g: string): State =>
    changed.some((c) => c.goal === g)
      ? "changed"
      : vague.some((v) => v.goal === g)
        ? "vague"
        : seen.has(g)
          ? "ok"
          : "unchecked";
  const noteOf = (g: string): Note | undefined =>
    changed.find((c) => c.goal === g) ?? vague.find((v) => v.goal === g);
  const left = uncheckedGoals(contents, check).length;
  const attention = changed.length + vague.length;
  const suggestions = [...changed, ...vague].filter((n) => n.better.length > 0);
  // The first goal that needs a look opens by itself, until the person opens or closes one.
  const open = opened === undefined ? ([...changed, ...vague][0]?.goal ?? null) : opened;
  const cut = visionForReading(contents).cut;
  const n = (count: number) => `${count} ${count === 1 ? "goal" : "goals"}`;
  return (
    <section
      aria-label="Goal check"
      className={cn(
        "shrink-0 overflow-y-auto border-b border-border text-xs scroll-thin",
        fill ? "min-h-0 flex-1" : "max-h-[40vh]",
      )}
      data-testid="studio-goal-check"
    >
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-background px-5 py-2">
        {checking ? (
          <Working since={check?.status === "checking" ? check.at : null}>
            {draft
              ? "Checking the goals against what you said, and that a test could prove each"
              : "Checking that a test could prove each goal"}
          </Working>
        ) : check?.status === "failed" ? (
          <span className="text-status-failed">Couldn't check the goals. {check.error}</span>
        ) : attention > 0 ? (
          <>
            <CircleHelp className="size-3.5 text-status-waiting" />
            <span className="font-medium">
              {changed.length > 0
                ? `${n(changed.length)} may not say what you meant`
                : `${n(vague.length)} of ${goals.length} need checks a test can prove`}
            </span>
            <span className="text-muted-foreground">
              The gap analysis compares the code with these goals.
            </span>
          </>
        ) : left > 0 ? (
          <span className="text-muted-foreground">
            {n(left)} {left === 1 ? "hasn't" : "haven't"} been checked yet.
          </span>
        ) : (
          <>
            <Check className="size-3.5 text-status-done" />
            {goals.length === 1 ? "The goal is" : `All ${goals.length} goals are`} checkable.
          </>
        )}
        <span className="ml-auto flex gap-1.5">
          {!checking && left > 0 && (
            <Button size="xs" variant="outline" onClick={() => run.mutate(contents)}>
              {check?.status === "failed" ? "Try again" : "Check the goals"}
            </Button>
          )}
          {!checking && onReplaceAll && suggestions.length > 1 && (
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                onReplaceAll(suggestions.map((s) => ({ goal: s.goal, better: s.better })))
              }
            >
              Use all suggestions
            </Button>
          )}
        </span>
      </div>
      {cut.length > 0 && (
        <p className="px-5 pt-2 text-2xs text-status-waiting" data-testid="studio-vision-cut">
          Studio reads the goals, out of scope, quality bar and protected areas in full. Too long to
          read whole: {cut.join(", ")}.
        </p>
      )}
      {draft && check?.status === "done" && check.changed === null && (
        <p className="px-5 pt-2 text-status-waiting">
          The draft couldn't be compared with what you said, so read its goals before you save.
        </p>
      )}
      <ul className="divide-y divide-border/60 py-1">
        {goals.map((g, i) => (
          <GoalRow
            key={g}
            index={i}
            goal={g}
            state={stateOf(g)}
            note={noteOf(g)}
            open={open === g}
            onToggle={() => setOpened(open === g ? null : g)}
            onReplace={onReplace}
          />
        ))}
      </ul>
    </section>
  );
}
