import type { Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ChartColumnBig, House, Inbox, PanelLeftClose, Search, X } from "lucide-react";
import { Hotkey } from "@/components/common/bits";
import { StatusDot } from "@/components/common/status-dot";
import { Button } from "@/components/ui/button";
import { TodaySpend } from "@/components/usage/today-spend";
import { useSnapshot } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useLayoutStore } from "@/stores/layout";
import { useUiStore } from "@/stores/ui";
import { Logo } from "../logo";
import { NavRow } from "./nav-row";
import { ProjectTree } from "./project-tree";
import { SidebarFooter } from "./sidebar-footer";

/** Waiting sessions in a soft amber box; hidden when nothing waits (§11.1). */
function WaitingOnYou({
  sessions,
  projectName,
}: {
  sessions: Session[];
  projectName: (id: string | null) => string;
}) {
  if (sessions.length === 0) return null;
  return (
    <div className="mx-3 mt-2 rounded-lg border border-status-waiting/15 bg-status-waiting/[0.04] p-1">
      <div className="flex items-center gap-2 px-2 pt-1 pb-0.5">
        <span className="text-3xs font-semibold tracking-[0.08em] text-status-waiting/90 uppercase">
          Waiting on you
        </span>
        <span className="ml-auto text-3xs font-semibold text-status-waiting tabular-nums">
          {sessions.length}
        </span>
      </div>
      {sessions.slice(0, 4).map((s) => (
        <NavRow
          key={s.id}
          href={`/sessions/${s.id}`}
          link={{ to: "/sessions/$sessionId", params: { sessionId: s.id } }}
          className="h-auto py-1"
        >
          <StatusDot status={s.status} className="mt-0.5 self-start" />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{s.title ?? s.purpose}</span>
            <span className="block truncate text-3xs text-muted-foreground">
              {projectName(s.projectId)}
            </span>
          </span>
        </NavRow>
      ))}
    </div>
  );
}

/**
 * The project tree pinned beside the page on wider screens, from the top bar's project
 * switcher. The top bar keeps Home, search, the Inbox and the app's actions, so the panel
 * holds only the projects, with the control that unpins it in its header.
 */
export function ProjectsPanel({ width }: { width: number }) {
  const unpin = () => useLayoutStore.getState().setProjectsPinned(false);
  return (
    <aside
      style={{ width }}
      aria-label="Projects"
      data-testid="projects-panel"
      className="flex h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
    >
      <div className="flex h-10 shrink-0 items-center pr-2 pl-5">
        <span className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
          Projects
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          className="ml-auto text-muted-foreground"
          onClick={unpin}
          aria-label="Unpin the projects side panel"
          title="Unpin the projects side panel"
        >
          <PanelLeftClose />
        </Button>
      </div>
      <ProjectTree />
    </aside>
  );
}

/**
 * The navigation drawer's content on phones and portrait tablets (§13): Home, Inbox, Usage,
 * what waits on you, the projects and the runner's state. Wider screens use the top bar
 * (`TopBar`), whose project switcher lists the projects and can pin this tree beside the page
 * (`ProjectsPanel`).
 */
export function Sidebar({ width, onClose }: { width: number | string; onClose?: () => void }) {
  const { data } = useSnapshot();
  const openPalette = useUiStore((s) => s.setPaletteOpen);

  const inbox = data?.inbox.filter((i) => i.status === "open") ?? [];
  const urgent = inbox.some((i) => i.kind === "approval" || i.kind === "question");
  const orchestrator = data?.sessions.findLast((s) => s.role === "orchestrator" && !s.archivedAt);
  const waiting = data?.sessions.filter((s) => s.status === "waiting" && s.role === "agent") ?? [];
  const projectName = (id: string | null) => data?.projects.find((p) => p.id === id)?.name ?? "";

  return (
    <aside
      style={{ width }}
      className="flex h-full shrink-0 flex-col bg-sidebar text-sidebar-foreground"
    >
      <div className="flex h-11 shrink-0 items-center gap-2 pr-2 pl-4">
        <Link
          to="/"
          onClick={onClose}
          aria-label="CodeFactory home"
          className="flex items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Logo className="size-7" />
          <span className="text-[15px] font-semibold tracking-tight">CodeFactory</span>
        </Link>
        {onClose && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto text-muted-foreground"
            onClick={onClose}
            aria-label="Close menu"
          >
            <X />
          </Button>
        )}
      </div>

      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={() => openPalette(true)}
          className="flex h-8 w-full items-center gap-2 rounded-md border border-sidebar-border bg-background/40 px-2.5 text-[13px] text-muted-foreground shadow-xs transition-colors hover:border-input hover:text-foreground pointer-coarse:h-10"
        >
          <Search className="size-3.5" />
          <span>Search or run…</span>
          <Hotkey keys="Ctrl K" className="ml-auto" />
        </button>
      </div>

      <nav className="flex flex-col gap-px px-3">
        <NavRow href="/" link={{ to: "/" }}>
          <House className="size-4 text-muted-foreground" />
          <span className="flex-1 font-medium">Home</span>
          {orchestrator && <StatusDot status={orchestrator.status} />}
        </NavRow>
        <NavRow href="/inbox" link={{ to: "/inbox" }}>
          <Inbox className="size-4 text-muted-foreground" />
          <span className="flex-1">Inbox</span>
          {inbox.length > 0 && (
            <span
              data-testid="sidebar-inbox-count"
              className={cn(
                "flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-3xs font-semibold tabular-nums",
                urgent
                  ? "bg-status-waiting text-black/80"
                  : "bg-sidebar-accent text-sidebar-foreground",
              )}
            >
              {inbox.length}
            </span>
          )}
        </NavRow>
        <NavRow href="/reports" link={{ to: "/reports" }}>
          <ChartColumnBig className="size-4 text-muted-foreground" />
          <span className="flex-1">Usage</span>
          <TodaySpend />
        </NavRow>
      </nav>

      <WaitingOnYou sessions={waiting} projectName={projectName} />

      <ProjectTree className="mt-3" />

      <SidebarFooter />
    </aside>
  );
}
