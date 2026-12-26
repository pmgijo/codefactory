import type { ForkOrigin } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRightLeft, GitFork, MessageSquareDashed, ScanSearch } from "lucide-react";
import { useEffect } from "react";
import { EmptyState } from "@/components/common/bits";
import { SplitView } from "@/components/thread/split-view";
import { ThreadView } from "@/components/thread/thread-view";
import { forkOriginText, isHandoff, isReview } from "@/lib/fork-origin";
import { useSession, useSnapshot } from "@/lib/queries";
import { splitPanels, stripTabs } from "@/lib/session-tabs";
import { useViewport } from "@/lib/viewport";
import { useLayoutStore } from "@/stores/layout";
import { useOpenSessionsStore } from "@/stores/open-sessions";

/**
 * A new fork's empty transcript: where it came from and that the agent remembers it. A handoff
 * says its brief is on the way instead (§9).
 */
function ForkedEmpty({ origin }: { origin: ForkOrigin }) {
  const sourceId = origin.sessionId;
  const source = useSession(sourceId);
  // Forked from a turn ("Fork from here"): the conversation and code end with that turn.
  const { upTo } = forkOriginText(origin);
  if (isReview(origin)) {
    return (
      <EmptyState icon={<ScanSearch />} title="Review session" className="flex-1">
        Reviews the changes of{" "}
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: sourceId }}
          className="font-medium text-foreground underline-offset-2 hover:underline"
        >
          {source ? (source.title ?? source.purpose) : "another session"}
        </Link>
        , read-only, in its own worktree with that session's code. Once the worktree is ready,
        CodeFactory sends the agent a review brief as its first message. The original session is
        unchanged.
      </EmptyState>
    );
  }
  if (isHandoff(origin)) {
    return (
      <EmptyState icon={<ArrowRightLeft />} title="Handed-off session" className="flex-1">
        Continues{" "}
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: sourceId }}
          className="font-medium text-foreground underline-offset-2 hover:underline"
        >
          {source ? (source.title ?? source.purpose) : "another session"}
        </Link>{" "}
        with its code so far, in its own worktree and branch. Once the worktree is ready,
        CodeFactory sends the agent a brief of the work as its first message. The original session
        is unchanged.
      </EmptyState>
    );
  }
  return (
    <EmptyState icon={<GitFork />} title="Forked session" className="flex-1">
      Forked from{" "}
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: sourceId }}
        className="font-medium text-foreground underline-offset-2 hover:underline"
      >
        {source ? (source.title ?? source.purpose) : "another session"}
      </Link>
      . The agent has the conversation and the code {upTo}, in its own worktree and branch. Send a
      message to continue; the original session is unchanged.
    </EmptyState>
  );
}

/** One session's centre column: header, transcript and composer, with its empty state. */
function SessionThread({ sessionId, focusItemId }: { sessionId: string; focusItemId?: string }) {
  const forkedFrom = useSession(sessionId)?.forkedFrom;
  return (
    <ThreadView
      sessionId={sessionId}
      focusItemId={focusItemId}
      empty={
        forkedFrom ? (
          <ForkedEmpty origin={forkedFrom} />
        ) : (
          <EmptyState icon={<MessageSquareDashed />} title="No messages yet" className="flex-1">
            Describe the task. The agent works in its own worktree and branch.
          </EmptyState>
        )
      }
    />
  );
}

/**
 * Any agent or PM session; `focusItemId` opens the transcript at that item, and `focusThread`
 * (a search hit inside a subagent's thread) also opens that thread beside it at the item. With
 * split view on, the session shows beside the newest other open tabs (§13).
 */
export function SessionPage({
  sessionId,
  focusItemId,
  focusThread,
}: {
  sessionId: string;
  focusItemId?: string;
  focusThread?: { threadId: string; itemId: string };
}) {
  const openChildThread = useLayoutStore((s) => s.openChildThread);
  const childThreadId = focusThread?.threadId;
  const childItemId = focusThread?.itemId;
  useEffect(() => {
    if (childThreadId && childItemId) openChildThread(sessionId, childThreadId, childItemId);
  }, [sessionId, childThreadId, childItemId, openChildThread]);
  const panels = useSplitPanels(sessionId);
  if (panels.length > 0) {
    return (
      <SplitView ids={panels} activeId={sessionId}>
        {(id) => (
          <SessionThread sessionId={id} focusItemId={id === sessionId ? focusItemId : undefined} />
        )}
      </SplitView>
    );
  }
  return <SessionThread key={sessionId} sessionId={sessionId} focusItemId={focusItemId} />;
}

/** The sessions split view shows beside this one, or none when it's off or doesn't apply. */
function useSplitPanels(sessionId: string): string[] {
  const { data } = useSnapshot();
  const { drawerNav } = useViewport();
  const split = useOpenSessionsStore((s) => s.split);
  const ids = useOpenSessionsStore((s) => s.ids);
  if (!split || drawerNav) return [];
  const tabs = stripTabs(data?.sessions ?? [], ids);
  return splitPanels(
    tabs.map((t) => t.session.id),
    sessionId,
  );
}
