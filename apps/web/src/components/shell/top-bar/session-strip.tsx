import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect } from "react";
import { Hotkey } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSnapshot } from "@/lib/queries";
import { isStripSession, stripTabs, tabAfterClose, waitingCount } from "@/lib/session-tabs";
import { formatCombo, shortcut } from "@/lib/shortcuts";
import { useOpenSessionsStore } from "@/stores/open-sessions";
import { useJumpToWaiting } from "../use-jump-waiting";
import { SessionTab } from "./session-tab";
import { useCurrentProject } from "./use-current-project";

/**
 * The sessions you have open, as tabs under the top bar (§13): the ones you visited, plus every
 * session that waits on you, wherever it is. The session on screen joins the strip. Closing a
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
  const jumpToWaiting = useJumpToWaiting();
  const sessions = data?.sessions;

  // The session on screen is open: it joins the strip, once the snapshot knows it.
  const current = sessionId ? sessions?.find((s) => s.id === sessionId) : undefined;
  useEffect(() => {
    if (current && isStripSession(current)) remember(current.id);
  }, [current, remember]);

  const tabs = stripTabs(sessions ?? [], ids);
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

  // Nothing to show yet: no empty strip taking up space.
  if (tabs.length === 0) return null;

  return (
    <nav
      aria-label="Open sessions"
      data-testid="session-strip"
      className="relative flex h-[38px] shrink-0 items-end gap-0.5 overflow-x-auto bg-sidebar px-3 scroll-thin after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-primary"
    >
      {tabs.map((tab) => (
        <SessionTab
          key={tab.session.id}
          tab={tab}
          active={tab.session.id === sessionId}
          projectName={projectName(tab.session.projectId)}
          onClose={() => closeTab(tab.session.id)}
        />
      ))}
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
          className="mb-1.5 ml-auto flex shrink-0 items-center gap-1.5 self-center rounded-md px-2 py-1 text-2xs whitespace-nowrap text-status-waiting outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:py-2"
        >
          {waiting} need{waiting === 1 ? "s" : ""} you
          <Hotkey keys={formatCombo(shortcut("nextWaiting").combo)} />
        </button>
      )}
    </nav>
  );
}
