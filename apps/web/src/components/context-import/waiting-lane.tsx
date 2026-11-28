import { Link } from "@tanstack/react-router";
import { FileCheck, MessageCircleQuestion, Play, RotateCcw, UserRound } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ImportCard } from "./board";
import { ImportCardButton } from "./import-card";

/** What the buttons of the "Waiting on you" lane do. */
export interface ImportActions {
  projectId: string;
  /** Put a failed topic back to work. */
  retry: (topicId: string) => void;
  /** Open the resume dialog (a new budget can be given there). */
  resume: () => void;
  busy: boolean;
}

/** What a card in the lane asks, with the button that does it in place. */
export function NeedAction({ card, actions }: { card: ImportCard; actions: ImportActions }) {
  const need = card.need;
  if (!need) return null;
  const { projectId } = actions;
  const topic = card.topic;
  return (
    <div
      className="flex flex-wrap items-center gap-1 px-2 pb-1.5"
      data-testid="import-need"
      data-need={need.kind}
    >
      <span className="mr-auto min-w-0 text-2xs font-medium text-status-waiting">{need.label}</span>
      {(need.kind === "review" || need.kind === "review_failed") && topic && (
        <Button size="xs" variant="outline" asChild>
          <Link
            to="/projects/$projectId/context"
            params={{ projectId }}
            search={{ draft: topic.slug }}
          >
            <FileCheck /> Review
          </Link>
        </Button>
      )}
      {need.kind === "retry" && topic && (
        <Button
          size="xs"
          variant="outline"
          disabled={actions.busy}
          onClick={() => actions.retry(topic.id)}
        >
          <RotateCcw /> Retry
        </Button>
      )}
      {need.kind === "answer" && card.sessionId && (
        <Button size="xs" variant="outline" asChild>
          <Link to="/sessions/$sessionId" params={{ sessionId: card.sessionId }}>
            <MessageCircleQuestion /> Open session
          </Link>
        </Button>
      )}
      {need.kind === "resume" && (
        <Button size="xs" variant="outline" disabled={actions.busy} onClick={actions.resume}>
          <Play /> Resume
        </Button>
      )}
    </div>
  );
}

/**
 * The lane of what waits on a person (§12.7): drafts to review, drafts that failed their check
 * twice, topics that stopped without a draft, an agent's question, and the import itself when
 * it stopped. Each card says what it needs and offers the action.
 */
export function WaitingOnYou({
  cards,
  now,
  wide,
  onOpen,
  actions,
}: {
  cards: ImportCard[];
  now: number;
  wide: boolean;
  onOpen: (card: ImportCard) => void;
  actions: ImportActions;
}) {
  const headingId = useId();
  if (cards.length === 0)
    return (
      <p
        className="flex items-center gap-1.5 px-1 text-2xs text-muted-foreground"
        data-testid="import-nothing-waits"
      >
        <UserRound className="size-3" aria-hidden /> Nothing waits on you.
      </p>
    );
  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "flex flex-col rounded-xl border border-status-waiting/40 bg-status-waiting/[0.04] p-2",
        wide && "max-h-[min(38vh,22rem)] shrink-0",
      )}
      data-testid="import-needs-you"
    >
      <h2
        id={headingId}
        className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-medium text-status-waiting"
      >
        <UserRound className="size-3.5 shrink-0" aria-hidden />
        <span className="whitespace-nowrap">Waiting on you</span>
        <span className="rounded-full bg-status-waiting/12 px-1.5 text-[10px] leading-4 tabular-nums">
          {cards.length}
        </span>
        <span className="hidden truncate font-normal text-muted-foreground sm:inline">
          Drafts to review, failed checks, and anything only you can move on
        </span>
      </h2>
      <ul
        className={cn(
          "grid gap-1.5",
          wide ? "min-h-0 grid-cols-4 overflow-y-auto scroll-thin" : "grid-cols-1 sm:grid-cols-2",
        )}
      >
        {cards.map((card) => (
          <li
            key={card.id}
            className="flex flex-col gap-1 rounded-lg border border-status-waiting/30 bg-card/60"
          >
            <ImportCardButton
              card={card}
              now={now}
              onOpen={onOpen}
              className="border-transparent bg-transparent shadow-none"
            />
            <NeedAction card={card} actions={actions} />
          </li>
        ))}
      </ul>
    </section>
  );
}
