import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { SessionTab } from "@/components/shell/top-bar/session-tab";
import { PanelActiveContext } from "@/lib/panel-active";
import { useSnapshot } from "@/lib/queries";
import { type StripTab, splitPanels, stripTabs, tabAfterClose } from "@/lib/session-tabs";
import { cn } from "@/lib/utils";
import { useViewport } from "@/lib/viewport";
import { useOpenSessionsStore } from "@/stores/open-sessions";

/**
 * The tabs split view shows for the session on screen (§13), in strip order, or none when split
 * view is off, the screen has no strip, or there is nothing to show beside it.
 */
export function useSplitPanels(sessionId: string | undefined): StripTab[] {
  const { data } = useSnapshot();
  const { drawerNav } = useViewport();
  const split = useOpenSessionsStore((s) => s.split);
  const ids = useOpenSessionsStore((s) => s.ids);
  const seen = useOpenSessionsStore((s) => s.seen);
  if (!split || drawerNav || !sessionId) return [];
  const tabs = stripTabs(data?.sessions ?? [], ids, seen);
  const shown = splitPanels(
    tabs.map((t) => t.session.id),
    sessionId,
  );
  return tabs.filter((t) => shown.includes(t.session.id));
}

/**
 * Split view (§13): sessions side by side as vertical panels, each its own session view under
 * its own tab (status, what it needs, close), while the strip shows them as one Split tab. The
 * session on screen is the active panel; clicking into another makes it the session on screen,
 * so the right panel, the terminal and the shortcuts follow it. Only the active panel's composer
 * takes focus and answers shortcuts (`PanelActiveContext`). Closing a panel's tab closes the tab.
 */
export function SplitView({
  tabs,
  activeId,
  children,
}: {
  tabs: readonly StripTab[];
  activeId: string;
  children: (id: string) => ReactNode;
}) {
  const navigate = useNavigate();
  const { data } = useSnapshot();
  const close = useOpenSessionsStore((s) => s.close);
  const markSeen = useOpenSessionsStore((s) => s.markSeen);
  // Every panel is on screen, so each is seen as it changes, not only the active one.
  useEffect(() => {
    for (const t of tabs) markSeen(t.session.id, t.session.updatedAt);
  }, [tabs, markSeen]);
  const projectName = (id: string | null) => data?.projects.find((p) => p.id === id)?.name ?? "";
  const closePanel = (id: string) => {
    // Leave the session first, or it joins the strip again as the one on screen.
    if (id === activeId) {
      const next = tabAfterClose(tabs, id);
      if (next) void navigate({ to: "/sessions/$sessionId", params: { sessionId: next } });
    }
    close(id);
  };
  return (
    <div className="flex min-h-0 flex-1" data-testid="split-view-panels">
      {tabs.map((tab) => {
        const id = tab.session.id;
        const active = id === activeId;
        const activate = () => {
          if (!active) void navigate({ to: "/sessions/$sessionId", params: { sessionId: id } });
        };
        return (
          <section
            key={id}
            aria-label={active ? "Active session" : "Session"}
            aria-current={active || undefined}
            className="flex min-w-0 flex-1 flex-col overflow-hidden border-l border-border first:border-l-0"
          >
            <div className="relative flex h-9 shrink-0 items-end bg-sidebar px-2 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border">
              <SessionTab
                tab={tab}
                active={active}
                projectName={projectName(tab.session.projectId)}
                onClose={() => closePanel(id)}
              />
            </div>
            <div
              onPointerDownCapture={activate}
              onFocusCapture={activate}
              className={cn("flex min-h-0 flex-1 flex-col", !active && "opacity-90")}
            >
              <PanelActiveContext.Provider value={active}>
                {children(id)}
              </PanelActiveContext.Provider>
            </div>
          </section>
        );
      })}
    </div>
  );
}
