import {
  type FactoryInterviewAnswerRequestInit,
  type FactoryItem,
  type InterviewAnswer,
  type InterviewQuestion,
  optionLetter,
  sourceText,
} from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useClient } from "@/lib/api";
import { factoryKeys } from "@/lib/factory";
import { ago } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * The interview form (§10.1 Clarify): each question with its options, a typed answer and the
 * analyst's suggestion with its source. "Answer the rest from context" takes every sourced
 * suggestion left open. After the work went on, an assumption can still be answered (Answer now).
 */

/** What a person chose for one question on the form. */
type Choice =
  | { kind: "option"; index: number }
  | { kind: "text"; text: string }
  | { kind: "suggestion" };

const BY: Record<InterviewAnswer["by"], string> = {
  user: "you",
  assistant: "the assistant",
  context: "context",
  assumption: "an assumption",
};

/** Who answered, in a few words: "you, on the issue (@maria-ops)", "an assumption". */
export function answeredBy(a: InterviewAnswer): string {
  if (a.by !== "user") return BY[a.by];
  if (a.via === "issue") return `a reply on the issue${a.login ? ` (@${a.login})` : ""}`;
  return a.via === "session" ? "you, in the session" : "you";
}

function Answered({ answer }: { answer: InterviewAnswer }) {
  const tone =
    answer.by === "assumption"
      ? "border-status-waiting/30 bg-status-waiting/[0.06]"
      : "border-status-done/30 bg-status-done/[0.06]";
  return (
    <p className={cn("rounded-md border px-2.5 py-1.5 text-[13px]", tone)} data-testid="answer">
      {answer.option !== null && (
        <span className="font-medium">{optionLetter(answer.option)}: </span>
      )}
      {answer.text}
      <span className="ml-1.5 text-2xs text-muted-foreground">
        · {answeredBy(answer)}
        {answer.flagged && " · flagged for you"}
        {answer.late && " · late"}
      </span>
    </p>
  );
}

function QuestionCard({
  q,
  n,
  choice,
  onChoose,
  open,
}: {
  q: InterviewQuestion;
  n: number;
  choice: Choice | undefined;
  onChoose: (c: Choice | undefined) => void;
  /** The question can still be answered here. */
  open: boolean;
}) {
  const s = q.suggestion;
  const name = `question-${q.id}`;
  return (
    <li
      className="space-y-2 rounded-xl border border-border bg-card p-4"
      data-testid="interview-question"
    >
      <div className="flex items-start gap-2">
        <span className="font-mono text-xs text-muted-foreground">{n}</span>
        <p className="min-w-0 flex-1 text-[14px] font-medium">{q.text}</p>
        {q.blocking && (
          <span className="rounded-full border border-status-waiting/40 px-2 py-0.5 text-3xs font-medium text-status-waiting">
            blocking
          </span>
        )}
      </div>
      {q.answer && <Answered answer={q.answer} />}
      {open && (
        <fieldset className="space-y-1.5 pl-5" aria-label={q.text}>
          {q.options.map((o, i) => (
            <label key={o} className="flex items-start gap-2 text-[13px]">
              <input
                type="radio"
                name={name}
                className="mt-1 accent-primary"
                checked={choice?.kind === "option" && choice.index === i}
                onChange={() => onChoose({ kind: "option", index: i })}
              />
              <span>
                <span className="font-mono text-2xs text-muted-foreground">{`${optionLetter(i)}. `}</span>
                {o}
                {s.option === i && (
                  <span className="ml-1.5 text-2xs text-muted-foreground">
                    suggested · {sourceText(s.source)}
                  </span>
                )}
              </span>
            </label>
          ))}
          <label className="flex items-start gap-2 text-[13px]">
            <input
              type="radio"
              name={name}
              className="mt-1 accent-primary"
              checked={choice?.kind === "text"}
              onChange={() => onChoose({ kind: "text", text: "" })}
            />
            <span className="w-full">
              {q.options.length > 0 ? "Other" : "Your answer"}
              {choice?.kind === "text" && (
                <Textarea
                  autoFocus
                  value={choice.text}
                  onChange={(e) => onChoose({ kind: "text", text: e.target.value })}
                  className="mt-1 min-h-14 text-[13px]"
                  aria-label={`Your answer to question ${n}`}
                />
              )}
            </span>
          </label>
          {s.option === null && (
            <p className="text-2xs text-muted-foreground">
              Suggested: {s.answer} · {sourceText(s.source)}
            </p>
          )}
          <Button
            size="xs"
            variant={choice?.kind === "suggestion" ? "secondary" : "outline"}
            onClick={() =>
              onChoose(choice?.kind === "suggestion" ? undefined : { kind: "suggestion" })
            }
          >
            {choice?.kind === "suggestion" ? <Check /> : <Sparkles />} Use the suggestion
          </Button>
        </fieldset>
      )}
    </li>
  );
}

type AnswerInit = NonNullable<FactoryInterviewAnswerRequestInit["answers"]>[number];

function toRequest(choices: Record<string, Choice>): AnswerInit[] {
  return Object.entries(choices).flatMap(([questionId, c]): AnswerInit[] => {
    if (c.kind === "option") return [{ questionId, option: c.index }];
    if (c.kind === "suggestion") return [{ questionId, suggestion: true }];
    return c.text.trim() ? [{ questionId, text: c.text.trim() }] : [];
  });
}

/** The form for an item's interview. */
export function InterviewForm({ item, projectId }: { item: FactoryItem; projectId: string }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const iv = item.interview;
  const send = useMutation({
    mutationFn: (restFromContext: boolean) =>
      client.factory.answerInterview(projectId, item.id, {
        answers: toRequest(choices),
        restFromContext,
        version: iv?.askedAt,
      }),
    onSuccess: (updated) => {
      setChoices({});
      toast.success(
        updated.interview?.state === "closed"
          ? "Answers recorded: the work goes on"
          : "Answers recorded: blocking questions are still open",
      );
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
    },
    onError: (e: Error) => {
      toast.error("Couldn't record your answers", { description: e.message });
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
    },
  });
  if (!iv) return <p className="text-sm text-muted-foreground">This item has no interview.</p>;
  const waiting = iv.state === "open";
  // Open questions while it waits; afterwards, the assumptions and answers from context.
  const answerable = (q: InterviewQuestion): boolean =>
    waiting ? !q.answer : q.answer?.by === "assumption" || q.answer?.by === "context";
  const given = toRequest(choices).length;
  const sourcedOpen = iv.questions.some(
    (q) => !q.answer && !choices[q.id] && q.suggestion.source.kind !== "none",
  );
  return (
    <div className="space-y-4" data-testid="interview-form">
      {iv.waitUntil && waiting && (
        <p className="text-2xs text-muted-foreground">
          Posted on the issue {ago(iv.postedAt ?? iv.askedAt)}. Unanswered blocking questions become
          assumptions on {new Date(iv.waitUntil).toLocaleString()}.
        </p>
      )}
      {!waiting && (
        <p className="text-2xs text-muted-foreground">
          The work went on. You can still answer an assumption or an answer from context: the agent
          revises its work while the pull request is open, or a follow-up issue is filed after the
          merge.
        </p>
      )}
      <ol className="space-y-3">
        {iv.questions.map((q, i) => (
          <QuestionCard
            key={q.id}
            q={q}
            n={i + 1}
            open={answerable(q)}
            choice={choices[q.id]}
            onChoose={(c) =>
              setChoices(({ [q.id]: _old, ...rest }) => (c ? { ...rest, [q.id]: c } : rest))
            }
          />
        ))}
      </ol>
      {iv.readings.length > 0 && (
        <section
          className="space-y-1 text-2xs text-muted-foreground"
          data-testid="interview-readings"
        >
          <p className="font-medium">Replies on the issue</p>
          {iv.readings.map((r) => (
            <p key={r.commentId}>
              @{r.login ?? "ghost"} ·{" "}
              {r.understood ? `understood as ${r.understood}` : "no answer read"}
              {r.by === "model" && " (read by the utility model)"} · {ago(r.at)}
            </p>
          ))}
        </section>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {waiting && (
          <Button
            variant="outline"
            disabled={send.isPending || !sourcedOpen}
            onClick={() => send.mutate(true)}
          >
            Answer the rest from context
          </Button>
        )}
        <Button
          className="ml-auto"
          disabled={send.isPending || given === 0}
          onClick={() => send.mutate(false)}
        >
          <Check /> {waiting ? "Submit answers" : "Answer now"}
        </Button>
      </div>
    </div>
  );
}
