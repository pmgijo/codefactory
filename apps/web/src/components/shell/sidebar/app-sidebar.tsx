import type { Project } from "@codefactory/contracts";
import { Link, useRouterState } from "@tanstack/react-router";
import { ChartColumnBig, FileText, House, Inbox, Search } from "lucide-react";
import { useEffect } from "react";
import { Hotkey } from "@/components/common/bits";
import { TodaySpend } from "@/components/usage/today-spend";
import { useProject, useSnapshot } from "@/lib/queries";
import { formatCombo, shortcut } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useLayoutStore } from "@/stores/layout";
import { useProjectTabStore } from "@/stores/project-tab";
import { useUiStore } from "@/stores/ui";
import { Logo } from "../logo";
import { BarActions } from "../top-bar/bar-actions";
import { ProjectSwitcher } from "../top-bar/project-switcher";
import { useCurrentProject } from "../top-bar/use-current-project";
import { ProjectNav, SideLink } from "./project-nav";
import { ProjectTree } from "./project-tree";

/** The project a path is in, so the sidebar can return to the page you were on there. */
function projectPage(pathname: string): { id: string; keep: boolean } | null {
  const m = /^\/projects\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!m?.[1]) return null;
  return { id: decodeURIComponent(m[1]), keep: m[2] !== "/new" };
}

/** The project on screen, or the last one you were in (remembered per browser). */
function useSidebarProject(): Project | undefined {
  const location = useRouterState({ select: (s) => s.location });
  const current = useCurrentProject();
  const last = useProjectTabStore((s) => s.last);
  const place = useProjectTabStore((s) => s.place);
  const lastProject = useProject(last ?? undefined);
  const page = projectPage(location.pathname);
  const href = location.href;
  useEffect(() => {
    if (page?.keep) place(page.id, href);
  }, [page?.id, page?.keep, href, place]);
  return current ?? lastProject;
}

/**
 * The app's sidebar on wider screens (§13): search (Ctrl K), Home, the Inbox and
 * Usage; the project switcher, and under it that project's pages (Product Studio's first, when it's on); the sessions you
 * have open; the project tree when pinned; and the runner's state and the app's actions at the
 * foot. Phones and portrait tablets use the navigation drawer instead (`MobileNavDrawer`).
 */
export function AppSidebar() {
  const { data } = useSnapshot();
  const openPalette = useUiStore((s) => s.setPaletteOpen);
  const pinned = useLayoutStore((s) => s.projectsPinned);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const project = useSidebarProject();
  const inbox = data?.inbox.filter((i) => i.status === "open") ?? [];
  const urgent = inbox.some((i) => i.kind === "approval" || i.kind === "question");

  return (
    <aside
      aria-label="Workspace"
      data-testid="app-sidebar"
      className="flex h-full w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
    >
      <div className="flex h-11 shrink-0 items-center gap-1 px-2" data-testid="top-bar">
        <Link
          to="/"
          aria-label="CodeFactory home"
          className="flex min-w-0 items-center gap-1 rounded-md p-1 pr-2 outline-none transition-colors hover:bg-sidebar-accent/70 focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Logo className="size-5" />
          <span className="text-[13px] font-semibold tracking-tight">CodeFactory</span>
        </Link>
      </div>
      <div className="px-2 pb-2">
        <button
          type="button"
          onClick={() => openPalette(true)}
          aria-label="Search or run"
          className="flex h-7 w-full items-center gap-2 rounded-md border border-sidebar-border bg-background/40 px-2 text-[13px] text-muted-foreground transition-colors hover:border-input hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none pointer-coarse:h-10"
        >
          <Search className="size-3.5 shrink-0" />
          <span className="truncate">Search or jump to…</span>
          <Hotkey keys={formatCombo(shortcut("palette").combo)} className="ml-auto shrink-0" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pb-3 scroll-thin">
        <nav aria-label="App" className="flex flex-col gap-px">
          <SideLink link={{ to: "/" }} active={path === "/"} icon={<House />}>
            Home
          </SideLink>
          <SideLink
            link={{ to: "/inbox" }}
            active={path === "/inbox"}
            icon={<Inbox />}
            after={
              inbox.length > 0 && (
                <span
                  data-testid="sidebar-inbox-count"
                  className={cn(
                    "text-2xs font-semibold tabular-nums",
                    urgent ? "text-status-waiting" : "text-muted-foreground",
                  )}
                >
                  {inbox.length}
                </span>
              )
            }
          >
            Inbox
          </SideLink>
          <SideLink
            link={{ to: "/reports" }}
            active={path === "/reports"}
            icon={<ChartColumnBig />}
            after={<TodaySpend />}
          >
            Usage
          </SideLink>
        </nav>
        {/* What is above covers every project. Below is a tree: the project chosen, and its pages. */}
        <div className="flex flex-col border-t border-sidebar-border pt-3">
          <ProjectSwitcher
            shown={project}
            className="h-8 w-full max-w-none border border-sidebar-border bg-background/40 hover:border-input [&>svg:last-child]:ml-auto"
          />
          {project && <ProjectNav project={project} />}
        </div>
        {pinned && (
          <div className="flex flex-col">
            <div className="flex h-7 items-center px-2 text-2xs font-medium text-muted-foreground">
              <FileText className="mr-1.5 size-3" aria-hidden="true" />
              Projects
            </div>
            <ProjectTree />
          </div>
        )}
      </div>
      <div className="flex h-10 shrink-0 items-center border-t border-sidebar-border px-2">
        <BarActions />
      </div>
    </aside>
  );
}
