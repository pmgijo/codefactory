import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PanelActiveContext } from "@/lib/panel-active";
import { cn } from "@/lib/utils";

/**
 * Split view (§13): sessions side by side as vertical panels, each its own session view. The
 * session on screen is the active panel; clicking into another makes it the session on screen,
 * so the right panel, the terminal and the shortcuts follow it. Only the active panel's composer
 * takes focus and answers shortcuts (`PanelActiveContext`).
 */
export function SplitView({
  ids,
  activeId,
  children,
}: {
  ids: readonly string[];
  activeId: string;
  children: (id: string) => ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <div className="flex min-h-0 flex-1" data-testid="split-view-panels">
      {ids.map((id) => {
        const active = id === activeId;
        const activate = () => {
          if (!active) void navigate({ to: "/sessions/$sessionId", params: { sessionId: id } });
        };
        return (
          <section
            key={id}
            aria-label={active ? "Active session" : "Session"}
            aria-current={active || undefined}
            onPointerDownCapture={activate}
            onFocusCapture={activate}
            className={cn(
              "relative flex min-w-0 flex-1 flex-col overflow-hidden border-l border-border first:border-l-0",
              active
                ? "before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:z-10 before:h-0.5 before:bg-primary"
                : "opacity-90",
            )}
          >
            <PanelActiveContext.Provider value={active}>{children(id)}</PanelActiveContext.Provider>
          </section>
        );
      })}
    </div>
  );
}
