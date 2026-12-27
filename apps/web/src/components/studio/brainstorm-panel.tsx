import type { StudioBrainstormRound, StudioView } from "@codefactory/contracts";
import { ArrowLeft, Check, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useStudioAction, useStudioCommand } from "@/lib/studio";

/** What a brainstorm is about: a capability or one of its epics. */
export interface BrainstormTarget {
  kind: "capability" | "epic";
  id: string;
  name: string;
}

const PROMPTS: Record<BrainstormTarget["kind"], string[]> = {
  capability: [
    "What would users miss most if this stayed as it is?",
    "What's the smallest version worth shipping first?",
    "What could go wrong with this for the bank or its customers?",
  ],
  epic: [
    "Which stories are missing?",
    "Which of these stories could wait?",
    "What edge cases should the acceptance criteria cover?",
  ],
};

/** One round: the question, the agent's thoughts, and its ideas to add as stories. */
function Round({
  projectId,
  targetId,
  round,
}: {
  projectId: string;
  targetId: string;
  round: StudioBrainstormRound;
}) {
  const [picked, setPicked] = useState<number[]>([]);
  const adopt = useStudioAction(
    projectId,
    (c, id, ideas: number[]) => c.studio.adoptIdeas(id, { targetId, roundId: round.id, ideas }),
    { success: "Added to the backlog to decide" },
  );
  const open = round.ideas.map((idea, i) => (idea.storyId ? -1 : i)).filter((i) => i >= 0);
  return (
    <li className="space-y-2 border-b border-border pb-3" data-testid="studio-brainstorm-round">
      <p className="text-xs font-medium">{round.question}</p>
      {round.status === "thinking" && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Thinking about it…
        </p>
      )}
      {round.status === "failed" && <p className="text-xs text-status-failed">{round.error}</p>}
      {round.answer && (
        <p className="whitespace-pre-line text-xs leading-relaxed text-muted-foreground">
          {round.answer}
        </p>
      )}
      {round.ideas.length > 0 && (
        <ul className="space-y-1">
          {round.ideas.map((idea, i) => {
            const added = Boolean(idea.storyId);
            const label = `Add idea ${idea.title}`;
            return (
              <li key={idea.title} className="flex items-start gap-2 text-xs">
                {added ? (
                  <Check className="mt-0.5 size-3.5 shrink-0 text-status-done" />
                ) : (
                  <input
                    type="checkbox"
                    aria-label={label}
                    className="mt-0.5"
                    checked={picked.includes(i)}
                    onChange={(e) =>
                      setPicked((p) => (e.target.checked ? [...p, i] : p.filter((x) => x !== i)))
                    }
                  />
                )}
                <span className={added ? "text-muted-foreground" : ""}>
                  {idea.title}
                  {idea.acceptanceCriteria.length > 0 && (
                    <span className="text-muted-foreground">
                      {" "}
                      · {idea.acceptanceCriteria.length} criteria
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {open.length > 0 && (
        <div className="flex gap-1.5">
          <Button
            size="sm"
            disabled={picked.length === 0 || adopt.isPending}
            onClick={() => adopt.mutate(picked, { onSuccess: () => setPicked([]) })}
          >
            Add {picked.length || ""} as stories
          </Button>
          {picked.length < open.length && (
            <Button size="sm" variant="ghost" onClick={() => setPicked(open)}>
              Select all
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * A brainstorm on a capability or an epic, in the capability's side panel: ask the agent, read
 * its thoughts, and add the ideas you want as proposed stories (for a capability, under a new
 * epic). Earlier questions go with each new one.
 */
export function BrainstormPanel({
  projectId,
  view,
  target,
  onBack,
}: {
  projectId: string;
  view: StudioView;
  target: BrainstormTarget;
  onBack: () => void;
}) {
  const [question, setQuestion] = useState("");
  const rounds = view.doc.brainstorms.find((b) => b.target.id === target.id)?.rounds ?? [];
  const thinking = rounds.some((r) => r.status === "thinking");
  const ask = useStudioAction(projectId, (c, id, q: string) =>
    c.studio.brainstorm(id, { kind: target.kind, id: target.id, question: q }),
  );
  const clear = useStudioCommand(projectId, (c, id) => c.studio.clearBrainstorm(id, target.id));
  return (
    <div className="space-y-3" data-testid="studio-brainstorm">
      <div className="flex items-center gap-1.5">
        <Button size="icon-xs" variant="ghost" aria-label="Back to the epics" onClick={onBack}>
          <ArrowLeft />
        </Button>
        <Sparkles className="size-3.5 text-status-waiting" />
        <h4 className="min-w-0 flex-1 truncate text-xs font-semibold">Brainstorm: {target.name}</h4>
        {rounds.length > 0 && (
          <Button size="xs" variant="ghost" onClick={() => clear.mutate()}>
            Clear
          </Button>
        )}
      </div>
      {rounds.length > 0 && (
        <ul className="space-y-3">
          {rounds.map((r) => (
            <Round key={r.id} projectId={projectId} targetId={target.id} round={r} />
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-1">
        {PROMPTS[target.kind].map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setQuestion(p)}
            className="rounded-full border border-border px-2 py-0.5 text-left text-3xs text-muted-foreground hover:border-input hover:text-foreground"
          >
            {p}
          </button>
        ))}
      </div>
      <Textarea
        aria-label="Brainstorm question"
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        rows={3}
        placeholder="Ask anything about it"
        className="text-xs"
      />
      <Button
        size="sm"
        disabled={question.trim().length < 3 || thinking || ask.isPending}
        onClick={() => ask.mutate(question.trim(), { onSuccess: () => setQuestion("") })}
      >
        <Sparkles /> Ask
      </Button>
    </div>
  );
}
