import type { BriefView, Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, MessageSquareText } from "lucide-react";
import { SessionComposer } from "@/components/composer/composer";
import { QueuedMessages } from "@/components/thread/queued-messages";
import { Transcript } from "@/components/thread/transcript";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession, useTranscript } from "@/lib/queries";
import { activeTurn } from "@/lib/transcript/reducer";
import { useComposerStore } from "@/stores/composer";

const PROMPTS = [
  "What did we not talk about that this needs?",
  "Which requirements are riskiest to build in this codebase?",
  "What could we leave out of the first release?",
  "Challenge the must-haves: which could wait?",
];

/** Suggested questions: a click puts one in the message box, to send as it is or change. */
function Prompts({ draftKey }: { draftKey: string }) {
  const setText = useComposerStore((s) => s.setText);
  return (
    <div className="flex flex-wrap gap-1 px-3 py-2">
      {PROMPTS.map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => setText(draftKey, p)}
          className="rounded-full border border-border px-2 py-0.5 text-left text-3xs text-muted-foreground hover:border-input hover:text-foreground"
        >
          {p}
        </button>
      ))}
    </div>
  );
}

/** The analyst's conversation and the message box, docked beside the brief. */
function AnalystChat({ session }: { session: Session }) {
  const { transcript, isLoading } = useTranscript(session.id);
  const threadId = transcript?.rootThreadId ?? session.rootThreadId ?? null;
  const running = Boolean(transcript && threadId && activeTurn(transcript, threadId));
  const hasItems = Boolean(
    transcript && threadId && (transcript.threads[threadId]?.itemIds.length ?? 0) > 0,
  );
  return (
    <>
      {hasItems && transcript && threadId ? (
        <Transcript
          transcript={transcript}
          threadId={threadId}
          sessionId={session.id}
          contentClassName="max-w-none px-3 pt-3 pb-2"
          compact
        />
      ) : isLoading ? (
        <div className="flex-1 space-y-3 p-3">
          <Skeleton className="ml-auto h-8 w-2/3 rounded-xl" />
          <Skeleton className="h-4 w-5/6" />
        </div>
      ) : (
        <div className="flex-1" />
      )}
      {!running && <Prompts draftKey={session.id} />}
      <QueuedMessages session={session} running={running} />
      <SessionComposer session={session} running={running} />
    </>
  );
}

/**
 * Talk the brief through with its analyst, here beside it: questions, what-ifs, challenges, or
 * a change to the draft. The analyst knows the sources, the code and the draft, and changes the
 * draft only when asked to.
 */
export function BrainstormPanel({ view }: { view: BriefView }) {
  const session = useSession(view.analyst?.sessionId);
  return (
    <aside
      className="flex min-h-[480px] min-w-0 flex-1 flex-col lg:min-h-0"
      aria-label="Brainstorm"
    >
      <header className="flex shrink-0 items-center gap-1.5 border-b border-border px-3 py-2">
        <MessageSquareText className="size-3.5 text-muted-foreground" aria-hidden />
        <h2 className="text-[13px] font-medium">Brainstorm with the analyst</h2>
        {session && (
          <Link
            to="/sessions/$sessionId"
            params={{ sessionId: session.id }}
            className="ml-auto inline-flex items-center gap-0.5 text-2xs text-primary hover:underline"
            title="The analyst's whole session"
          >
            Full view <ArrowUpRight className="size-3" aria-hidden />
          </Link>
        )}
      </header>
      {session ? (
        <AnalystChat session={session} />
      ) : (
        <p className="p-3 text-2xs text-muted-foreground">
          {view.analyst
            ? "Loading the analyst's conversation…"
            : "Add your sources and choose Draft requirements. The analyst then answers here: ask it about gaps, risks and what-ifs, or to change the draft."}
        </p>
      )}
    </aside>
  );
}
