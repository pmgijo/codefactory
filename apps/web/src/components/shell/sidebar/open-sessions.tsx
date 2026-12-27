import type { Project } from "@codefactory/contracts";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Columns3, Plus, X } from "lucide-react";
import { useEffect } from "react";
import { Hotkey } from "@/components/common/bits";
import { StatusDot } from "@/components/common/status-dot";
import { useSplitPanels } from "@/components/thread/split-view";
import { Button } from "@/components/ui/button";
import { useSnapshot } from "@/lib/queries";
import {
  isStripSession,
  type StripTab,
  stripTabs,
  tabAfterClose,
  waitingCount,
} from "@/lib/session-tabs";
import { formatCombo, shortcut } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useOpenSessionsStore } from "@/stores/open-sessions";
import { useJumpToWaiting } from "../use-jump-waiting";
import { rowActive, rowBase } from "./nav-row";

/** What a row says beside its title: what it needs from you, or what happened meanwhile. */
function Badge({ tab }: { tab: StripTab }) {
  if (tab.need) {
    return (
      <span className="shrink-0 rounded-[4px] bg-status-waiting/20 px-1 text-3xs font-medium text-status-waiting">
        {tab.need === "spec" ? "Approve spec" : "Needs you"}
      </span>
    );
  }
  if (tab.news === "done")
    return <span className="size-1.5 shrink-0 rounded-full bg-status-done" />;
  if (tab.news === "failed") {
    return <span className="size-1.5 shrink-0 rounded-full bg-status-failed" />;
  }
  return null;
}

/**
 * The sessions you have open, in the sidebar (§13): the sessions you visited and every session
 * that waits on you, longest first. One that waits on you has no close button, so nothing that
 * needs you is hidden. The header holds Split view and New session; "N need you" opens the next
 * one (Alt+N).
 */
export function OpenSessions({ project }: { project: Project | undefined }) {
  const { data } = useSnapshot();
  const navigate = useNavigate();
  const { sessionId } = useParams({ strict: false }) as { sessionId?: string };
  const ids = useOpenSessionsStore((s) => s.ids);
  const remember = useOpenSessionsStore((s) => s.remember);
  const close = useOpenSessionsStore((s) => s.close);
  const seen = useOpenSessionsStore((s) => s.seen);
  const markSeen = useOpenSessionsStore((s) => s.markSeen);
  const split = useOpenSessionsStore((s) => s.split);
  const toggleSplit = useOpenSessionsStore((s) => s.toggleSplit);
  const jumpToWaiting = useJumpToWaiting();
  const sessions = data?.sessions;

  // The session on screen is open: it joins the list, once the snapshot knows it.
  const current = sessionId ? sessions?.find((s) => s.id === sessionId) : undefined;
  useEffect(() => {
    if (current && isStripSession(current)) remember(current.id);
  }, [current, remember]);
  // What you are looking at is seen as it changes, so only other rows light up with news.
  const currentId = current?.id;
  const currentAt = current?.updatedAt;
  useEffect(() => {
    if (currentId && currentAt) markSeen(currentId, currentAt);
  }, [currentId, currentAt, markSeen]);

  const tabs = stripTabs(sessions ?? [], ids, seen);
  const panels = useSplitPanels(sessionId);
  const inSplit = new Set(panels.map((t) => t.session.id));
  const waiting = waitingCount(sessions ?? []);
  const projectName = (id: string | null) => data?.projects.find((p) => p.id === id)?.name ?? "";
  const canSplit =
    Boolean(sessionId) && tabs.length >= 2 && tabs.some((t) => t.session.id === sessionId);

  const closeTab = (id: string) => {
    if (id === sessionId) {
      const next = tabAfterClose(tabs, id);
      if (next) void navigate({ to: "/sessions/$sessionId", params: { sessionId: next } });
      else if (project)
        void navigate({ to: "/projects/$projectId", params: { projectId: project.id } });
      else void navigate({ to: "/" });
    }
    close(id);
  };

  return (
    <nav aria-label="Open sessions" data-testid="session-strip" className="flex flex-col gap-px">
      <div className="flex h-7 items-center gap-0.5 pr-1 pl-2">
        <span className="flex-1 text-2xs font-medium text-muted-foreground">Open sessions</span>
        {canSplit && (
          <Button
            variant="ghost"
            size="icon-xs"
            className={cn("text-muted-foreground", split && "bg-sidebar-accent text-foreground")}
            onClick={toggleSplit}
            aria-pressed={split}
            aria-label="Split view"
            title={split ? "Back to one session" : "Split view: open sessions side by side"}
            data-testid="split-view"
          >
            <Columns3 />
          </Button>
        )}
        {project && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground"
            asChild
            title={`New session in ${project.name}`}
          >
            <Link
              to="/projects/$projectId/new"
              params={{ projectId: project.id }}
              aria-label="New session"
            >
              <Plus />
            </Link>
          </Button>
        )}
      </div>
      {waiting > 0 && (
        <button
          type="button"
          onClick={jumpToWaiting}
          data-testid="jump-waiting"
          className={cn(rowBase, "text-status-waiting hover:text-status-waiting")}
        >
          <span className="size-1.5 shrink-0 rounded-full bg-status-waiting" aria-hidden="true" />
          <span className="flex-1 text-left">
            {waiting} need{waiting === 1 ? "s" : ""} you
          </span>
          <Hotkey keys={formatCombo(shortcut("nextWaiting").combo)} />
        </button>
      )}
      {tabs.map((tab) => {
        const s = tab.session;
        const active = s.id === sessionId || (split && inSplit.has(s.id));
        return (
          <div key={s.id} className="group/open relative" data-session-id={s.id}>
            <Link
              to="/sessions/$sessionId"
              params={{ sessionId: s.id }}
              title={`${s.title ?? s.purpose}${projectName(s.projectId) ? ` · ${projectName(s.projectId)}` : ""}`}
              aria-current={s.id === sessionId ? "page" : undefined}
              className={cn(rowBase, "pr-7", active && rowActive)}
            >
              <StatusDot status={s.status} />
              <span className="min-w-0 flex-1 truncate">{s.title ?? s.purpose}</span>
              <Badge tab={tab} />
            </Link>
            {!tab.waiting && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Close ${s.title ?? s.purpose}`}
                onClick={() => closeTab(s.id)}
                className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground opacity-0 group-hover/open:opacity-100 focus-visible:opacity-100 touch:opacity-100"
              >
                <X />
              </Button>
            )}
          </div>
        );
      })}
      {tabs.length === 0 && (
        <p className="px-2 py-1 text-2xs text-muted-foreground">Sessions you open show here.</p>
      )}
    </nav>
  );
}
