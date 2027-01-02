import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Columns3, Plus } from "lucide-react";
import { useEffect } from "react";
import { Hotkey } from "@/components/common/bits";
import { useSplitPanels } from "@/components/thread/split-view";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSnapshot } from "@/lib/queries";
import { isStripSession, stripTabs, tabAfterClose, waitingCount } from "@/lib/session-tabs";
import { formatCombo, shortcut } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useOpenSessionsStore } from "@/stores/open-sessions";
import { useJumpToWaiting } from "../use-jump-waiting";
import { HomeTab } from "./home-tab";
import { ProjectTab } from "./project-tab";
import { SessionTab } from "./session-tab";
import { SplitTab } from "./split-tab";
import { TAB_LIST_FROM, TabListMenu } from "./tab-list-menu";
import { useCurrentProject } from "./use-current-project";

/**
 * Home and the sessions you have open, as tabs under the top bar (§13): Home first, pinned, then
 * the project you are in (or were in last), then the sessions you visited, plus every session that waits on you, wherever it is. The session on screen joins the strip. Closing a
 * tab only takes it off the strip; the session lives on in its project.
 */
export function SessionStrip() {
  const { data } = useSnapshot();
  const navigate = useNavigate();
  const { sessionId } = useParams({ strict: false }) as { sessionId?: string };
  const project = useCurrentProject();
  const ids = useOpenSessionsStore((s) => s.ids);
  const remember = useOpenSessionsStore((s) => s.remember);
  const close = useOpenSessionsStore((s) => s.close);
  const seen = useOpenSessionsStore((s) => s.seen);
  const markSeen = useOpenSessionsStore((s) => s.markSeen);
  const split = useOpenSessionsStore((s) => s.split);
  const toggleSplit = useOpenSessionsStore((s) => s.toggleSplit);
  const jumpToWaiting = useJumpToWaiting();
  const sessions = data?.sessions;

  // The session on screen is open: it joins the strip, once the snapshot knows it.
  const current = sessionId ? sessions?.find((s) => s.id === sessionId) : undefined;
  useEffect(() => {
    if (current && isStripSession(current)) remember(current.id);
  }, [current, remember]);
  // What you are looking at is seen as it changes, so only other tabs light up with news.
  const currentId = current?.id;
  const currentAt = current?.updatedAt;
  useEffect(() => {
    if (currentId && currentAt) markSeen(currentId, currentAt);
  }, [currentId, currentAt, markSeen]);

  const tabs = stripTabs(sessions ?? [], ids, seen);
  // In split view the sessions side by side show as one tab; each panel carries its own.
  const panels = useSplitPanels(sessionId);
  const inSplit = new Set(panels.map((t) => t.session.id));
  const waiting = waitingCount(sessions ?? []);
  const projectName = (id: string | null) => data?.projects.find((p) => p.id === id)?.name ?? "";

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
    <nav
      aria-label="Open sessions"
      data-testid="session-strip"
      className="relative flex h-9 shrink-0 items-end gap-0.5 border-sidebar-border bg-sidebar px-2.5 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-sidebar-border"
    >
      <HomeTab />
      <ProjectTab />
      {/* The session tabs share the room between Home and the controls, which never scroll away. */}
      <div className="flex h-full min-w-0 flex-1 items-end gap-0.5 overflow-x-auto overflow-y-hidden scroll-thin">
        {panels.length > 0 && <SplitTab tabs={panels} />}
        {tabs
          .filter((tab) => !inSplit.has(tab.session.id))
          .map((tab) => (
            <SessionTab
              key={tab.session.id}
              tab={tab}
              active={tab.session.id === sessionId}
              projectName={projectName(tab.session.projectId)}
              onClose={() => closeTab(tab.session.id)}
            />
          ))}
      </div>
      {tabs.length >= TAB_LIST_FROM && (
        <div className="mb-0.5 self-center">
          <TabListMenu tabs={tabs} activeId={sessionId} projectName={projectName} />
        </div>
      )}
      {/* Split view: the session on screen and the newest other tabs side by side (§13). */}
      {sessionId && tabs.length >= 2 && tabs.some((t) => t.session.id === sessionId) && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn(
                "mb-0.5 ml-1 shrink-0 self-center text-muted-foreground",
                split && "bg-sidebar-accent text-foreground",
              )}
              onClick={toggleSplit}
              aria-pressed={split}
              aria-label="Split view"
              data-testid="split-view"
            >
              <Columns3 />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {split ? "Back to tabs" : "Split view: open tabs side by side"}
          </TooltipContent>
        </Tooltip>
      )}
      {project && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="mb-0.5 ml-1 shrink-0 self-center text-muted-foreground"
              asChild
            >
              <Link
                to="/projects/$projectId/new"
                params={{ projectId: project.id }}
                aria-label="New session"
              >
                <Plus />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>New session in {project.name}</TooltipContent>
        </Tooltip>
      )}
      {waiting > 0 && (
        <button
          type="button"
          onClick={jumpToWaiting}
          data-testid="jump-waiting"
          className="mb-1.5 flex shrink-0 items-center gap-1.5 self-center rounded-md px-2 py-1 text-2xs whitespace-nowrap text-status-waiting outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:py-2"
        >
          {waiting} need{waiting === 1 ? "s" : ""} you
          <Hotkey keys={formatCombo(shortcut("nextWaiting").combo)} />
        </button>
      )}
    </nav>
  );
}
