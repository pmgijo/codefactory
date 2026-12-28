import { Outlet, useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { useRoleSession } from "@/components/orchestration/role-chat";
import { AddProjectDialog } from "@/components/setup/add-project-dialog";
import { HandoffDialog } from "@/components/thread/handoff-dialog";
import { ReviewDialog } from "@/components/thread/review-dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { RightPanel } from "@/components/workbench/right-panel";
import { TerminalDrawer } from "@/components/workbench/terminal-drawer";
import { useSession, useSnapshot } from "@/lib/queries";
import { hasRightPanel } from "@/lib/session-workspace";
import { useViewport } from "@/lib/viewport";
import { DRAWER, RIGHT, useLayoutStore } from "@/stores/layout";
import { CommandPalette } from "./command-palette";
import { LiveEffects } from "./live-effects";
import { MobileNavDrawer } from "./mobile-nav";
import { ResizeHandle } from "./resize-handle";
import { ShortcutsDialog, useGlobalShortcuts } from "./shortcuts";
import { AppSidebar } from "./sidebar/app-sidebar";
import { SessionStrip } from "./top-bar/session-strip";
import { UpdateBanner } from "./update-banner";

/** The session shown in the centre, if the current route is a thread. */
export function useCurrentSessionId(): string | undefined {
  const params = useParams({ strict: false }) as { sessionId?: string; projectId?: string };
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const pm = useRoleSession("pm", params.projectId ?? null);
  if (params.sessionId) return params.sessionId;
  // Home is a dashboard with Chief docked beside it, not Chief's session: no session panel.
  if (params.projectId && pathname.endsWith("/pm")) return pm?.id;
  return undefined;
}

/** Send a fresh install to the first-run checklist (§14) once, from the home route. */
function useFirstRunRedirect() {
  const { data } = useSnapshot();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const pending = data ? !data.settings.setup.completed : false;
  useEffect(() => {
    if (pending && pathname === "/") void navigate({ to: "/setup" });
  }, [pending, pathname, navigate]);
}

/**
 * The sidebar on the left (§13: project switcher, search, Home, Inbox, the project's pages, the
 * open sessions and the app's actions), then the centre and the right panel, with resizable
 * dividers and an optional terminal drawer. On phones and portrait tablets there is no sidebar:
 * pages carry a menu button that opens the navigation drawer, and the right panel is a
 * full-screen sheet; touch tablets in landscape keep the sidebar and get an overlay panel.
 */
export function AppShell() {
  const layout = useLayoutStore();
  const viewport = useViewport();
  const sessionId = useCurrentSessionId();
  // Every agent session has the panel, in a worktree or in place (#409).
  const hasWorkbench = hasRightPanel(useSession(sessionId));
  useGlobalShortcuts();
  useFirstRunRedirect();
  const panel = sessionId && hasWorkbench ? sessionId : null;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <div className="flex min-h-0 flex-1">
        {!viewport.drawerNav && <AppSidebar />}
        <main className="relative flex min-w-0 flex-1 flex-col">
          {/* Home, the open project and each open session as tabs, as before the sidebar. */}
          {!viewport.drawerNav && <SessionStrip />}
          <UpdateBanner />
          <div className="flex min-h-0 flex-1 flex-col">
            <Outlet />
          </div>
          {layout.drawerOpen && !viewport.phone && (
            <>
              <ResizeHandle
                orientation="horizontal"
                label="Resize terminal"
                value={layout.drawerHeight}
                direction={-1}
                onResize={layout.setDrawerHeight}
                onReset={() => layout.setDrawerHeight(DRAWER.default)}
              />
              <div style={{ height: layout.drawerHeight }} className="shrink-0">
                <TerminalDrawer sessionId={sessionId ?? null} />
              </div>
            </>
          )}
        </main>

        {panel && viewport.sheetPanels && (
          <Sheet open={layout.rightSheetOpen} onOpenChange={(open) => layout.toggleRight(open)}>
            <SheetContent
              side="right"
              showCloseButton={false}
              className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-none md:data-[side=right]:w-[min(42rem,85vw)]"
              data-testid="right-sheet"
            >
              <SheetTitle className="sr-only">Session panel</SheetTitle>
              <SheetDescription className="sr-only">Diff, files, browser and more</SheetDescription>
              <RightPanel sessionId={panel} width="100%" />
            </SheetContent>
          </Sheet>
        )}
        {panel && !viewport.sheetPanels && layout.rightOpen && (
          <>
            <ResizeHandle
              label="Resize panel"
              value={layout.rightWidth}
              direction={-1}
              onResize={layout.setRightWidth}
              onReset={() => layout.setRightWidth(RIGHT.default)}
            />
            <RightPanel sessionId={panel} width={layout.rightWidth} />
          </>
        )}
      </div>

      {viewport.drawerNav && <MobileNavDrawer />}
      <CommandPalette />
      <AddProjectDialog />
      <HandoffDialog />
      <ReviewDialog />
      <ShortcutsDialog />
      <LiveEffects />
    </div>
  );
}
