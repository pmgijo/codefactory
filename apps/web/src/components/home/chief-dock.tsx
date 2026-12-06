import type { Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Bot, RotateCcw } from "lucide-react";
import { useMemo } from "react";
import { SessionComposer } from "@/components/composer/composer";
import { latestTurns } from "@/components/factory-view/latest-turns";
import { roleDraftKey, StartComposer, useRoleSession } from "@/components/orchestration/role-chat";
import { useStartFresh } from "@/components/orchestration/start-fresh";
import { QueuedMessages } from "@/components/thread/queued-messages";
import { Transcript } from "@/components/thread/transcript";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranscript } from "@/lib/queries";
import { useServerReach } from "@/lib/server-reach";
import { activeTurn } from "@/lib/transcript/reducer";
import { useLayoutStore } from "@/stores/layout";
import { ChiefEmpty } from "./chief-suggestions";
import { ServerConnecting, ServerOffline } from "./server-offline";

/** The title of each half of Home ("What's going on", "Chief"): one size for both. */
export const SECTION_TITLE = "text-xl font-semibold tracking-tight";

/** Turns the dock shows; the full chat has the rest. */
const LATEST_TURNS = 4;

function ChiefThread({ session }: { session: Session }) {
  const { transcript, isLoading } = useTranscript(session.id, { turns: LATEST_TURNS });
  const threadId = transcript?.rootThreadId ?? session.rootThreadId ?? null;
  const running = Boolean(transcript && threadId && activeTurn(transcript, threadId));
  const latest = useMemo(
    () => (transcript && threadId ? latestTurns(transcript, threadId, LATEST_TURNS) : null),
    [transcript, threadId],
  );
  const hasItems = Boolean(
    latest && threadId && (latest.transcript.threads[threadId]?.itemIds.length ?? 0) > 0,
  );
  return (
    <>
      {latest && latest.hidden > 0 && (
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: session.id }}
          className="shrink-0 border-b border-border px-3 py-1.5 text-center text-3xs text-muted-foreground hover:text-foreground"
          data-testid="chief-dock-earlier"
        >
          {latest.hidden} earlier {latest.hidden === 1 ? "turn" : "turns"} in the full chat
        </Link>
      )}
      {hasItems && latest && threadId ? (
        <Transcript
          transcript={latest.transcript}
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
        <ChiefEmpty draftKey={session.id} />
      )}
      <QueuedMessages session={session} running={running} />
      <SessionComposer session={session} running={running} />
    </>
  );
}

/**
 * "New conversation": archives Chief's current conversation (read-only, kept) and starts a new
 * one, after a confirmation (the same "Start fresh" as the full chat's menu, §8.1).
 */
function NewConversation({ session }: { session: Session }) {
  const fresh = useStartFresh(session, session.status === "running", { linkEarlier: false });
  if (!fresh.available) return null;
  return (
    <>
      <button
        type="button"
        onClick={fresh.open}
        disabled={fresh.blocked !== null}
        title={fresh.blocked ?? "Archive this conversation and begin a new one"}
        className="inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
        data-testid="chief-dock-new-conversation"
      >
        <RotateCcw className="size-3" aria-hidden /> New conversation
      </button>
      {fresh.dialog}
    </>
  );
}

/**
 * Chief beside Home (§8.1, §13): its latest messages and the session composer, or the start
 * composer while Chief has not started. The whole conversation is one click away.
 */
export function ChiefDock({
  onHide,
  wide = false,
  share,
}: {
  /** Close it; without one (docked beside Home on a wide screen) it has no Hide. */
  onHide?: () => void;
  /** Fill the container (the sheet on touch screens). */
  wide?: boolean;
  /**
   * Take this share (0 to 1) of the row beside Home's page, whatever the window's width; the
   * divider before it sets it (`homeChiefShare`).
   */
  share?: number;
}) {
  const session = useRoleSession("orchestrator", null);
  const reach = useServerReach();
  const width = useLayoutStore((s) => s.chiefWidth);
  const sized = wide ? "h-full w-full" : share !== undefined ? "min-w-0 shrink-0" : "shrink-0";
  const style = wide ? undefined : share !== undefined ? { width: `${share * 100}%` } : { width };
  return (
    <aside
      aria-label="Chief"
      style={style}
      className={`flex flex-col bg-panel ${sized}`}
      data-testid="home-chief-dock"
    >
      {/* The same top padding as Home's page, so the two titles sit on one line. */}
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-4 pt-3 pb-2 sm:px-6">
        <Bot className="size-5 text-primary" aria-hidden />
        <h2 className={SECTION_TITLE}>Chief</h2>
        <span className="text-2xs text-muted-foreground">
          {session?.status === "running" ? "answering…" : "all projects"}
        </span>
        {session && (
          <Link
            to="/sessions/$sessionId"
            params={{ sessionId: session.id }}
            className="ml-auto inline-flex items-center gap-0.5 text-2xs text-primary hover:underline"
          >
            Open full chat <ArrowUpRight className="size-3" aria-hidden />
          </Link>
        )}
        {session && <NewConversation session={session} />}
        {onHide && (
          <button
            type="button"
            onClick={onHide}
            className={`text-2xs text-muted-foreground hover:text-foreground ${session ? "" : "ml-auto"}`}
          >
            Hide
          </button>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col">
        {/* Without the server Chief can't answer: say so instead of a composer that can't send. */}
        {reach === "offline" ? (
          <ServerOffline compact />
        ) : reach === "connecting" && !session ? (
          <ServerConnecting className="p-4" testId="chief-connecting" />
        ) : session ? (
          <ChiefThread session={session} />
        ) : (
          <>
            <ChiefEmpty draftKey={roleDraftKey("orchestrator", null)} />
            <StartComposer kind="orchestrator" projectId={null} />
          </>
        )}
      </div>
    </aside>
  );
}
