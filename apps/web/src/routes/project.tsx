import { isFactoryMode } from "@codefactory/contracts";
import { AutonomyPanel } from "@/components/factory/autonomy-dialog";
import { OpenFactoryViewButton } from "@/components/factory/factory-actions";
import { ProjectGithub } from "@/components/github/project-github";
import { ProjectJiraSettings } from "@/components/jira/jira-settings";
import { ProjectJira } from "@/components/jira/jira-tasks";
import { ProjectOverview } from "@/components/project/overview";
import { ProjectExecution } from "@/components/project/project-execution";
import { ProjectFrame } from "@/components/project/project-frame";
import { ProjectSettings } from "@/components/project/project-settings";
import { ProjectTiersSettings } from "@/components/project/project-tiers";
import { RemoveProject } from "@/components/project/remove-project";
import { SessionsTab } from "@/components/project/sessions-tab";
import { WorkPage } from "@/components/work/work-page";
import { useProjectStatus } from "@/lib/orchestration";
import { useSnapshot } from "@/lib/queries";
import { activeSessions, type SessionView, sessionCounts } from "@/lib/session-filter";

/** The pages of a project that share one address; Automations, Context and Vision are routes. */
/** `work` is the landing page; `activity` is what Overview was. */
export type ProjectTab = "work" | "activity" | "sessions" | "github" | "jira" | "settings";

/**
 * A project (§8.4, §9, §13): one tab bar for the whole project. Overview, Sessions, GitHub and
 * Settings (where the autonomy mode lives) are this page, told apart by `tab`; Automations,
 * Context and Vision are pages of their own under the same tab bar.
 */
export function ProjectPage({
  projectId,
  tab,
  sessionView = "active",
}: {
  projectId: string;
  tab: ProjectTab;
  /** Active sessions, or the archived ones (the sidebar's "N archived" row opens these). */
  sessionView?: SessionView;
}) {
  const { data } = useSnapshot();
  const { work } = useProjectStatus(projectId);
  const project = data?.projects.find((p) => p.id === projectId);
  if (!data || !project) return null;
  // The archived list is part of Sessions, whichever tab the address names.
  const open: ProjectTab = sessionView === "archived" ? "sessions" : tab;
  const active = activeSessions(data.sessions, projectId);
  const factory = isFactoryMode(project.autonomyMode);
  const titleOf = (id: string | null) => data.sessions.find((s) => s.id === id)?.title ?? null;

  return (
    <ProjectFrame
      projectId={projectId}
      section={open}
      actions={factory ? <OpenFactoryViewButton projectId={projectId} /> : undefined}
    >
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto w-full max-w-6xl space-y-8 px-6 py-6">
          {open === "work" ? (
            <WorkPage project={project} />
          ) : open === "github" ? (
            <ProjectGithub project={project} showIssues={false} />
          ) : open === "jira" ? (
            <ProjectJira project={project} />
          ) : open === "settings" ? (
            <div className="space-y-10">
              <AutonomyPanel project={project} />
              <ProjectSettings project={project} />
              <ProjectTiersSettings project={project} />
              <ProjectExecution project={project} />
              <ProjectJiraSettings project={project} />
              <RemoveProject project={project} />
            </div>
          ) : open === "sessions" ? (
            <SessionsTab
              projectId={projectId}
              view={sessionView}
              active={active}
              counts={sessionCounts(data, projectId)}
            />
          ) : (
            <ProjectOverview
              project={project}
              work={work}
              sessions={active}
              factory={factory}
              titleOf={titleOf}
            />
          )}
        </div>
      </div>
    </ProjectFrame>
  );
}
