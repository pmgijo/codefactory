import type { Project, Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Archive, ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { useSnapshotData } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { ArchiveProjectDialog } from "../sidebar/archive-project-dialog";
import { childGroup, childRow, rowActive, rowBase } from "../sidebar/nav-row";
import { ProjectTile, sortSessions } from "../sidebar/project-group";
import { type GroupPosition, useProjectMenu } from "../sidebar/project-menu";
import { ProjectSessions } from "../sidebar/project-sessions";
import { RowMenu, RowMenuButton, useRowMenu } from "../sidebar/row-menu";

/**
 * One project in the top bar's switcher: a single row (tile, name, session count, and a dot
 * when something waits on you) whose chevron shows its sessions beneath it. The name opens the
 * project. The row menu pins, moves and archives it, as in the sidebar.
 */
export function SwitcherRow({
  project,
  sessions,
  position,
  current,
  expanded,
  onExpand,
  onOpen,
}: {
  project: Project;
  sessions: Session[];
  position: GroupPosition;
  /** The project the page on screen belongs to. */
  current: boolean;
  expanded: boolean;
  onExpand: (open: boolean) => void;
  /** Called when the name is chosen, so the switcher closes. */
  onOpen: () => void;
}) {
  const menu = useRowMenu();
  const [archiving, setArchiving] = useState(false);
  const entries = useProjectMenu(project, position, () => setArchiving(true));
  const agents = sortSessions(sessions.filter((s) => s.role === "agent" && !s.archivedAt));
  const archived = useSnapshotData((s) => s.archivedSessionCounts[project.id] ?? 0, 0);
  const waiting = agents.some((s) => s.status === "waiting");
  const childrenId = `switcher-sessions-${project.id}`;

  return (
    <div data-project-id={project.id} data-current={current || undefined} className="flex flex-col">
      <RowMenu menu={menu} entries={entries}>
        <div
          className={cn(
            rowBase,
            "group/head gap-1 pr-1 pl-0.5",
            current && rowActive,
            current && "before:-left-[3px]",
          )}
        >
          <button
            type="button"
            tabIndex={-1}
            onClick={() => onExpand(!expanded)}
            aria-label={`${expanded ? "Hide" : "Show"} sessions of ${project.name}`}
            aria-expanded={expanded}
            aria-controls={expanded ? childrenId : undefined}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-border hover:text-foreground"
          >
            <ChevronRight
              className={cn("size-3 transition-transform duration-150", expanded && "rotate-90")}
            />
          </button>
          <Link
            to="/projects/$projectId"
            params={{ projectId: project.id }}
            data-nav-row="project"
            aria-expanded={expanded}
            aria-current={current ? "page" : undefined}
            onClick={onOpen}
            className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <ProjectTile project={project} />
            <span className="truncate font-medium">{project.name}</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5 pr-1 transition-opacity group-hover/head:opacity-0 group-has-[[data-state=open]]/head:opacity-0">
              {waiting && (
                <span className="size-1.5 rounded-full bg-status-waiting">
                  <span className="sr-only">, waiting on you</span>
                </span>
              )}
              <span className="text-3xs text-muted-foreground tabular-nums">
                {agents.length}
                <span className="sr-only"> {agents.length === 1 ? "session" : "sessions"}</span>
              </span>
            </span>
          </Link>
          {/* Shown on hover in the place of the count, so the row keeps one width. */}
          <div className="absolute right-1 flex items-center opacity-0 transition-opacity group-hover/head:opacity-100 has-[[data-state=open]]:opacity-100 touch:static touch:opacity-100">
            <Link
              to="/projects/$projectId/new"
              params={{ projectId: project.id }}
              tabIndex={-1}
              onClick={onOpen}
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-border hover:text-foreground"
              title="New session"
              aria-label={`New session in ${project.name}`}
            >
              <Plus className="size-3.5" />
            </Link>
            <RowMenuButton menu={menu} entries={entries} label={`${project.name} actions`} />
          </div>
        </div>
      </RowMenu>
      <ArchiveProjectDialog
        project={project}
        sessions={sessions}
        open={archiving}
        onOpenChange={setArchiving}
      />
      {expanded && (
        <div id={childrenId} data-switcher-children className={cn(childGroup, "mt-px mb-1")}>
          <ProjectSessions sessions={agents} />
          {archived > 0 && (
            <Link
              to="/projects/$projectId"
              params={{ projectId: project.id }}
              search={{ tab: "sessions", archived: true }}
              onClick={onOpen}
              className={cn(rowBase, childRow, "h-7 text-xs text-muted-foreground/70")}
            >
              <Archive className="size-3.5 shrink-0" />
              <span className="truncate">{archived} archived</span>
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
