import { isFactoryMode } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Bot, FolderGit2, GitBranch, MessageSquarePlus } from "lucide-react";
import type { ReactNode } from "react";
import { AutonomyModeButton } from "@/components/factory/autonomy-dialog";
import { QuickChat } from "@/components/factory-view/quick-chat";
import { MobileNavButton } from "@/components/shell/mobile-nav";
import { ResizeHandle } from "@/components/shell/resize-handle";
import { ProjectTile } from "@/components/shell/sidebar/project-group";
import { Button } from "@/components/ui/button";
import { useAutomations } from "@/lib/automations";
import { useContextDrafts } from "@/lib/context";
import { useProject, useSnapshotData } from "@/lib/queries";
import { activeSessions } from "@/lib/session-filter";
import { useStudioEnabled } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { useViewport } from "@/lib/viewport";
import { CHIEF, useLayoutStore } from "@/stores/layout";
import { type ProjectSection, ProjectTabs } from "./project-tabs";

/**
 * Every page of a project (§13): who it is and how it runs on top, one tab bar for all of it
 * (Overview, Sessions, GitHub, Automations, Context, Vision, Settings) with the open page's own
 * buttons at its right end, the page itself, and the project's Assistant docked beside it. One
 * main button, New session. Requirements has its own analyst panel, so the Assistant is hidden
 * there. On touch screens and narrow tablets the Assistant opens as a page of its own.
 */
export function ProjectFrame({
  projectId,
  section,
  actions,
  children,
}: {
  projectId: string;
  section: ProjectSection;
  /** The open page's own buttons, at the right end of the tab bar. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const project = useProject(projectId);
  const viewport = useViewport();
  const assistantOpen = useLayoutStore((s) => s.assistantOpen);
  const toggleAssistant = useLayoutStore((s) => s.toggleAssistant);
  const dockWidth = useLayoutStore((s) => s.chiefWidth);
  const setDockWidth = useLayoutStore((s) => s.setChiefWidth);
  const sessions = useSnapshotData((s) => activeSessions(s.sessions, projectId).length, 0);
  const automations = useAutomations(projectId).data?.automations;
  const toReview = useContextDrafts(projectId).data?.drafts.length ?? 0;
  const studio = useStudioEnabled();
  if (!project) return null;
  const on = automations?.filter((a) => a.states[0]?.enabled).length ?? 0;
  // Requirements and Product Studio have their own side panels and agents.
  const showAssistant = section !== "requirements" && section !== "studio";
  // On the Assistant's own page the chat is the page: nothing docks beside it.
  const docked = showAssistant && assistantOpen && !viewport.sheetPanels && section !== "assistant";

  return (
    <>
      <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-border px-4 py-1.5 sm:h-11 sm:flex-nowrap sm:px-5 sm:py-0">
        <MobileNavButton />
        <ProjectTile project={project} className="size-5 text-2xs" />
        <h1 className="min-w-[5rem] truncate text-[14px] font-medium">{project.name}</h1>
        <div className="hidden min-w-0 items-center gap-2 truncate text-2xs text-muted-foreground sm:flex">
          {project.kind === "github" ? (
            <span className="flex items-center gap-1" data-testid="project-github-repo">
              <GitBranch className="size-3" /> {project.github.owner}/{project.github.repo}
            </span>
          ) : (
            <span className="flex items-center gap-1">
              <FolderGit2 className="size-3" /> Local folder
            </span>
          )}
          <AutonomyModeButton project={project} toSettings />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {showAssistant &&
            (viewport.sheetPanels ? (
              <Button size="sm" variant="outline" asChild>
                <Link to="/projects/$projectId/pm" params={{ projectId }}>
                  <Bot /> Assistant
                </Link>
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                aria-pressed={assistantOpen}
                className={cn(assistantOpen && "bg-accent")}
                onClick={() => toggleAssistant()}
              >
                <Bot /> Assistant
              </Button>
            ))}
          <Button size="sm" asChild>
            <Link to="/projects/$projectId/new" params={{ projectId }}>
              <MessageSquarePlus /> New session
            </Link>
          </Button>
        </div>
      </header>
      <ProjectTabs
        projectId={projectId}
        section={section}
        counts={{ sessions, automations: on, context: toReview }}
        factory={isFactoryMode(project.autonomyMode)}
        github={project.kind === "github"}
        jira={Boolean(project.jira)}
        security={Boolean(project.security || project.sonar)}
        studio={studio}
        navHidden={!viewport.drawerNav}
        actions={actions}
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
        {docked && (
          <>
            <ResizeHandle
              label="Resize Assistant"
              value={dockWidth}
              direction={-1}
              onResize={setDockWidth}
              onReset={() => setDockWidth(CHIEF.default)}
            />
            <aside
              aria-label="Assistant"
              style={{ width: dockWidth }}
              className="flex shrink-0 flex-col bg-panel"
              data-testid="project-assistant-dock"
            >
              <QuickChat projectId={projectId} onCollapse={() => toggleAssistant(false)} />
            </aside>
          </>
        )}
      </div>
    </>
  );
}
