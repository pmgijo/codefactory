import type { StudioGoal, StudioView, StudioVisionDraft } from "@codefactory/contracts";
import { ArrowDown, ArrowUp, Loader2, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useStudioAction, useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { StudioHeader } from "./studio-header";

const when = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Write a paragraph and have the agent draft the statement and goals from it. */
function ParagraphForm({
  projectId,
  initial,
  onCancel,
}: {
  projectId: string;
  initial: string;
  onCancel?: () => void;
}) {
  const [paragraph, setParagraph] = useState(initial);
  const draft = useStudioAction(projectId, (c, id, p: string) => c.studio.draftVision(id, p));
  const short = paragraph.trim().length < 20;
  return (
    <div className="space-y-3" data-testid="studio-vision-paragraph">
      <div className="space-y-1">
        <h3 className="text-[15px] font-semibold tracking-tight">What is this product for?</h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Write a paragraph the way you'd explain it to a new team member: who it's for, what it
          does for them and what good looks like. The agent turns it into a vision statement and
          goals you can edit before you approve them.
        </p>
      </div>
      <Textarea
        aria-label="Product paragraph"
        value={paragraph}
        onChange={(e) => setParagraph(e.target.value)}
        rows={7}
        placeholder="We help brokers get home loans approved faster…"
        className="min-h-40 text-[13px] leading-relaxed"
      />
      <div className="flex items-center gap-2">
        <Button disabled={short || draft.isPending} onClick={() => draft.mutate(paragraph.trim())}>
          <Sparkles /> Draft with agent
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        {short && paragraph.length > 0 && (
          <span className="text-2xs text-muted-foreground">A sentence or two more, please.</span>
        )}
      </div>
    </div>
  );
}

function GoalRow({
  goal,
  index,
  count,
  onChange,
  onMove,
  onRemove,
}: {
  goal: StudioGoal;
  index: number;
  count: number;
  onChange: (g: StudioGoal) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  return (
    <li className="group flex gap-3 border-b border-border py-2.5 last:border-b-0">
      <span className="mt-1.5 w-5 shrink-0 text-right text-2xs text-muted-foreground tabular-nums">
        {index + 1}
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <Input
          aria-label={`Goal ${index + 1}`}
          value={goal.title}
          onChange={(e) => onChange({ ...goal, title: e.target.value })}
          className="font-medium"
        />
        <Input
          aria-label={`Outcome of goal ${index + 1}`}
          value={goal.outcome}
          placeholder="How we'll know it's met"
          onChange={(e) => onChange({ ...goal, outcome: e.target.value })}
          className="text-xs text-muted-foreground"
        />
        {goal.fromSentence && (
          <p className="text-2xs text-muted-foreground">From: “{goal.fromSentence}”</p>
        )}
      </div>
      <div className="flex shrink-0 items-start gap-0.5 pt-0.5">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Move up"
          disabled={index === 0}
          onClick={() => onMove(-1)}
        >
          <ArrowUp />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Move down"
          disabled={index === count - 1}
          onClick={() => onMove(1)}
        >
          <ArrowDown />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Remove goal" onClick={onRemove}>
          <Trash2 />
        </Button>
      </div>
    </li>
  );
}

/** Edit the agent's draft (or write one), then approve it as the next version. */
function DraftEditor({ projectId, draft }: { projectId: string; draft: StudioVisionDraft }) {
  const [statement, setStatement] = useState(draft.statement);
  const [goals, setGoals] = useState(draft.goals);
  // A newer draft from the server (the agent finished, or another tab saved) replaces the form.
  useEffect(() => {
    setStatement(draft.statement);
    setGoals(draft.goals);
  }, [draft.statement, draft.goals]);
  const save = useStudioCommand(projectId, (c, id) =>
    c.studio.saveVision(id, { statement, goals: clean(goals) }),
  );
  const approve = useStudioCommand(
    projectId,
    async (c, id) => {
      await c.studio.saveVision(id, { statement, goals: clean(goals) });
      return c.studio.approveVision(id);
    },
    { success: "Vision approved" },
  );
  const discard = useStudioCommand(projectId, (c, id) => c.studio.discardVision(id));
  const dirty =
    statement !== draft.statement || JSON.stringify(goals) !== JSON.stringify(draft.goals);
  const valid = statement.trim().length > 0 && clean(goals).length > 0;
  const move = (i: number, by: -1 | 1) =>
    setGoals((gs) => {
      const next = [...gs];
      const [g] = next.splice(i, 1);
      if (g) next.splice(i + by, 0, g);
      return next;
    });
  return (
    <div className="space-y-5" data-testid="studio-vision-draft">
      {draft.paragraph && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">Your paragraph</summary>
          <p className="mt-1.5 leading-relaxed whitespace-pre-wrap">{draft.paragraph}</p>
        </details>
      )}
      <section className="space-y-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">Vision statement</h3>
        <Textarea
          aria-label="Vision statement"
          value={statement}
          onChange={(e) => setStatement(e.target.value)}
          rows={3}
          className="text-[14px] leading-relaxed"
        />
      </section>
      <section className="space-y-1">
        <div className="flex items-center">
          <h3 className="text-xs font-medium text-muted-foreground">Goals</h3>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() =>
              setGoals((gs) => [
                ...gs,
                { id: crypto.randomUUID(), title: "", outcome: "", fromSentence: null },
              ])
            }
          >
            <Plus /> Add goal
          </Button>
        </div>
        <ul className="border-t border-border">
          {goals.map((g, i) => (
            <GoalRow
              key={g.id}
              goal={g}
              index={i}
              count={goals.length}
              onChange={(next) => setGoals((gs) => gs.map((x) => (x.id === g.id ? next : x)))}
              onMove={(by) => move(i, by)}
              onRemove={() => setGoals((gs) => gs.filter((x) => x.id !== g.id))}
            />
          ))}
          {goals.length === 0 && (
            <li className="py-3 text-xs text-muted-foreground">No goals yet. Add one.</li>
          )}
        </ul>
      </section>
      <div className="flex items-center gap-2 border-t border-border pt-4">
        <Button disabled={!valid || approve.isPending} onClick={() => approve.mutate()}>
          Approve vision
        </Button>
        <Button variant="outline" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
          Save draft
        </Button>
        <Button variant="ghost" className="ml-auto" onClick={() => discard.mutate()}>
          Discard draft
        </Button>
      </div>
    </div>
  );
}

/** Goals with a title, trimmed. */
function clean(goals: StudioGoal[]): StudioGoal[] {
  return goals
    .map((g) => ({ ...g, title: g.title.trim(), outcome: g.outcome.trim() }))
    .filter((g) => g.title.length > 0);
}

function ApprovedVision({ projectId, view }: { projectId: string; view: StudioView }) {
  const versions = view.doc.vision.versions;
  const current = versions.at(-1);
  const edit = useStudioCommand(projectId, (c, id) => c.studio.editVision(id));
  const [redraft, setRedraft] = useState(false);
  if (!current) return null;
  if (redraft) {
    return (
      <ParagraphForm
        projectId={projectId}
        initial={current.paragraph}
        onCancel={() => setRedraft(false)}
      />
    );
  }
  return (
    <div className="space-y-6" data-testid="studio-vision-approved">
      <section className="space-y-2">
        <div className="flex items-center gap-2 text-2xs text-muted-foreground">
          <span className="rounded-[4px] border border-border px-1.5 py-0.5 font-medium text-foreground">
            v{current.version}
          </span>
          Approved {when(current.approvedAt)}
        </div>
        <p className="text-[15px] leading-relaxed font-medium">{current.statement}</p>
      </section>
      <section>
        <h3 className="mb-1 text-xs font-medium text-muted-foreground">Goals</h3>
        <ol className="border-t border-border">
          {current.goals.map((g, i) => (
            <li key={g.id} className="flex gap-3 border-b border-border py-2.5">
              <span className="w-5 shrink-0 text-right text-2xs text-muted-foreground tabular-nums">
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-medium">{g.title}</p>
                {g.outcome && <p className="text-xs text-muted-foreground">{g.outcome}</p>}
              </div>
            </li>
          ))}
        </ol>
      </section>
      <div className="flex items-center gap-2">
        <Button variant="outline" onClick={() => edit.mutate()} disabled={edit.isPending}>
          Edit
        </Button>
        <Button variant="ghost" onClick={() => setRedraft(true)}>
          <RotateCcw /> Redraft from a paragraph
        </Button>
      </div>
      {versions.length > 1 && (
        <section>
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">Earlier versions</h3>
          <ul className="border-t border-border">
            {versions
              .slice(0, -1)
              .reverse()
              .map((v) => (
                <li key={v.version} className="flex gap-3 border-b border-border py-2 text-xs">
                  <span className="w-8 shrink-0 text-muted-foreground">v{v.version}</span>
                  <span className="min-w-0 flex-1 truncate">{v.statement}</span>
                  <span className="shrink-0 text-muted-foreground">{when(v.approvedAt)}</span>
                </li>
              ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * Product Studio's Vision: a paragraph, the agent's draft of a statement and goals, the person's
 * edits, then approval as a numbered version. The goals feed the scans and the backlog.
 */
export function VisionPage({ projectId, view }: { projectId: string; view: StudioView }) {
  const { draft, versions } = view.doc.vision;
  const current = versions.at(-1);
  const retry = useStudioAction(projectId, (c, id, p: string) => c.studio.draftVision(id, p));
  const writeOwn = useStudioCommand(projectId, (c, id) =>
    c.studio.saveVision(id, { statement: "", goals: [] }),
  );
  const discard = useStudioCommand(projectId, (c, id) => c.studio.discardVision(id));
  let body: ReactNode;
  if (draft?.status === "drafting") {
    body = (
      <div
        className="flex items-center gap-2 py-8 text-[13px] text-muted-foreground"
        data-testid="studio-vision-drafting"
      >
        <Loader2 className="size-4 animate-spin" /> The agent is drafting your vision statement and
        goals…
      </div>
    );
  } else if (draft?.status === "failed") {
    body = (
      <div className="space-y-3" data-testid="studio-vision-failed">
        <p className="text-[13px]">The draft didn't come through.</p>
        <p className="text-xs text-status-failed">{draft.error}</p>
        <div className="flex gap-2">
          <Button onClick={() => retry.mutate(draft.paragraph)} disabled={retry.isPending}>
            Try again
          </Button>
          <Button variant="outline" onClick={() => writeOwn.mutate()}>
            Write it myself
          </Button>
          <Button variant="ghost" onClick={() => discard.mutate()}>
            Discard
          </Button>
        </div>
      </div>
    );
  } else if (draft) {
    body = <DraftEditor projectId={projectId} draft={draft} />;
  } else if (current) {
    body = <ApprovedVision projectId={projectId} view={view} />;
  } else {
    body = <ParagraphForm projectId={projectId} initial="" />;
  }
  return (
    <>
      <StudioHeader
        title="Vision"
        detail={
          draft
            ? current
              ? `Draft of v${current.version + 1}`
              : "Draft"
            : current
              ? `v${current.version}`
              : null
        }
      />
      <div className={cn("mx-auto w-full max-w-2xl px-6 py-6")}>{body}</div>
    </>
  );
}
