import type {
  StudioCodeClue,
  StudioView,
  StudioVisionIdea,
  StudioVisionIdeaAnswer,
  StudioVisionTopic,
  StudioVisionTurn,
} from "@codefactory/contracts";
import { ArrowUp, Check, CodeXml, Loader2, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useStudioAction, useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";

const TOPICS: { key: StudioVisionTopic; label: string }[] = [
  { key: "users", label: "Who uses it" },
  { key: "journeys", label: "What they can do" },
  { key: "rules", label: "Rules" },
  { key: "messages", label: "Who is told what" },
  { key: "scope", label: "Out of scope" },
  { key: "quality", label: "Quality" },
];

const ANSWERS: { key: StudioVisionIdeaAnswer; label: string }[] = [
  { key: "yes", label: "Yes" },
  { key: "no", label: "No" },
  { key: "later", label: "Later" },
];

/** Marks what comes from a spot in the product's own code; pointing at it says which. */
function FromCode({ clue }: { clue: StudioCodeClue }) {
  return (
    <span
      title={`${clue.at}: ${clue.says}`}
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-1.5 py-px align-middle text-2xs font-normal text-muted-foreground"
    >
      <CodeXml className="size-3" /> Seen in your code
    </span>
  );
}

/** Something the agent thinks is missing; it only counts once the person says yes. */
function Idea({
  idea,
  disabled,
  onAnswer,
}: {
  idea: StudioVisionIdea;
  disabled: boolean;
  onAnswer: (answer: StudioVisionIdeaAnswer) => void;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-xs">
      <span
        className={cn(
          "min-w-48 flex-1 leading-relaxed",
          idea.answer === "no" && "text-muted-foreground line-through",
        )}
      >
        {idea.text}
      </span>
      {idea.clue && <FromCode clue={idea.clue} />}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would add a frame to each row */}
      <span role="group" aria-label={`Answer: ${idea.text}`} className="flex gap-1">
        {ANSWERS.map((a) => {
          const on = idea.answer === a.key;
          return (
            <Button
              key={a.key}
              size="xs"
              variant={on ? "default" : "outline"}
              aria-pressed={on}
              disabled={disabled}
              onClick={() => onAnswer(on ? "open" : a.key)}
            >
              {a.label}
            </Button>
          );
        })}
      </span>
    </li>
  );
}

function Turn({
  turn,
  answering,
  onAnswer,
  onRetry,
}: {
  turn: StudioVisionTurn;
  answering: boolean;
  onAnswer: (id: string, answer: StudioVisionIdeaAnswer) => void;
  /** Only the last turn can be tried again. */
  onRetry?: () => void;
}) {
  return (
    <li className="space-y-3" data-testid="studio-vision-turn">
      <p className="ml-auto w-fit max-w-[85%] rounded-lg bg-muted px-3 py-2 text-sm leading-relaxed whitespace-pre-line">
        {turn.said}
      </p>
      {turn.status === "thinking" && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Thinking about it…
        </p>
      )}
      {turn.status === "failed" && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-status-failed">{turn.error}</span>
          {onRetry && (
            <Button size="xs" variant="outline" onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      )}
      {turn.reply && (
        <p className="text-sm leading-relaxed whitespace-pre-line text-muted-foreground">
          {turn.reply}
        </p>
      )}
      {turn.ideas.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border">
          <p className="flex items-center gap-1.5 border-b border-border bg-muted/40 px-3 py-1.5 text-2xs text-muted-foreground">
            <Sparkles className="size-3" /> Suggestions. Only the ones you say yes to become goals.
          </p>
          <ul className="divide-y divide-border">
            {turn.ideas.map((i) => (
              <Idea
                key={i.id}
                idea={i}
                disabled={answering}
                onAnswer={(answer) => onAnswer(i.id, answer)}
              />
            ))}
          </ul>
        </div>
      )}
      {turn.question && (
        <p className="text-sm leading-relaxed font-medium whitespace-pre-line">
          {turn.question} {turn.clue && <FromCode clue={turn.clue} />}
        </p>
      )}
    </li>
  );
}

/**
 * The brainstorm before a vision: the person says what they want in their own words, the agent
 * asks one question at a time and suggests what may be missing, and the vision is drafted from
 * it whenever they are ready.
 */
export function VisionTalk({ projectId, view }: { projectId: string; view: StudioView }) {
  const talk = view.doc.vision.talk;
  const turns = talk?.turns ?? [];
  const last = turns.at(-1);
  const thinking = last?.status === "thinking";
  const [words, setWords] = useState("");
  const say = useStudioAction(projectId, (c, id, text: string) => c.studio.sayInVision(id, text));
  const answer = useStudioAction(
    projectId,
    (c, id, a: { idea: string; answer: StudioVisionIdeaAnswer }) =>
      c.studio.answerVisionIdea(id, a.idea, a.answer),
  );
  const draft = useStudioCommand(projectId, (c, id) => c.studio.draftVisionFromTalk(id));
  const clear = useStudioCommand(projectId, (c, id) => c.studio.clearVisionTalk(id));
  const busy = thinking || say.isPending;
  const ideas = turns.flatMap((t) => t.ideas);
  const open = ideas.filter((i) => i.answer === "open").length;
  const covered = new Set(talk?.covered);
  const ready = last?.status === "done" && (!last.question || covered.size === TOPICS.length);
  // After only answering suggestions there is nothing to type, yet the talk should go on.
  const answered = Boolean(last?.ideas.some((i) => i.answer !== "open"));
  const text = words.trim() || (answered ? "I've answered your suggestions." : "");
  const send = () => {
    if (text && !busy) say.mutate(text, { onSuccess: () => setWords("") });
  };
  const end = useRef<HTMLDivElement>(null);
  const seen = `${turns.length}:${last?.status}`;
  useEffect(() => {
    // jsdom has no scrollIntoView.
    if (seen !== "0:undefined") end.current?.scrollIntoView?.({ block: "end" });
  }, [seen]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="studio-vision-talk">
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="px-5 py-6">
          {turns.length === 0 ? (
            <div className="space-y-2 pt-6">
              <h3 className="text-lg font-semibold tracking-tight">What do you want to achieve?</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Say it in your own words, as messy as you like: who it's for, what they should be
                able to do, what bothers you today. The agent asks about what's missing, one
                question at a time, then drafts the vision for you to check.
              </p>
            </div>
          ) : (
            <ul className="space-y-8">
              {turns.map((t) => (
                <Turn
                  key={t.id}
                  turn={t}
                  answering={answer.isPending}
                  onAnswer={(idea, a) => answer.mutate({ idea, answer: a })}
                  onRetry={t === last && !busy ? () => say.mutate(t.said) : undefined}
                />
              ))}
            </ul>
          )}
          <div ref={end} />
        </div>
      </div>
      <div className="shrink-0 border-t border-border">
        <div className="space-y-2.5 px-5 py-3">
          {turns.length > 0 && (
            <ul
              aria-label="What we've covered"
              className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted-foreground"
            >
              {TOPICS.map((t) => {
                const done = covered.has(t.key);
                return (
                  <li
                    key={t.key}
                    className={cn("flex items-center gap-1", done && "text-foreground")}
                  >
                    {done ? (
                      <Check className="size-3 text-status-done" />
                    ) : (
                      <span className="mx-0.5 size-2 rounded-full border border-input" />
                    )}
                    {t.label}
                    {done && <span className="sr-only">, covered</span>}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex items-end gap-2">
            <Textarea
              aria-label="Your message"
              value={words}
              maxLength={8_000}
              onChange={(e) => setWords(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                send();
              }}
              rows={turns.length === 0 ? 5 : 2}
              placeholder={turns.length === 0 ? "I want…" : "Your answer…"}
              className="max-h-60 text-sm leading-relaxed"
            />
            <Button
              size="icon"
              aria-label={words.trim() || !answered ? "Send" : "Carry on"}
              disabled={!text || busy}
              onClick={send}
            >
              <ArrowUp />
            </Button>
          </div>
          {turns.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={ready ? "default" : "outline"}
                disabled={busy || draft.isPending}
                onClick={draft.mutate}
              >
                <Sparkles /> Draft the vision
              </Button>
              {last?.question && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => say.mutate("Skip this question.")}
                >
                  Skip this question
                </Button>
              )}
              {open > 0 && (
                <span className="text-2xs text-muted-foreground">
                  {open} {open === 1 ? "suggestion isn't" : "suggestions aren't"} answered yet, so{" "}
                  {open === 1 ? "it" : "they"} won't be in the draft.
                </span>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto text-muted-foreground"
                onClick={() => {
                  if (window.confirm("Start over? This conversation is deleted.")) clear.mutate();
                }}
              >
                Start over
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
