import { isFactoryMode } from "@codefactory/contracts";
import { AutonomyPanel } from "@/components/factory/autonomy-dialog";
import { FactoryPanel } from "@/components/factory/factory-panel";
import { ProjectGithub } from "@/components/github/project-github";
import { ProjectJiraSettings } from "@/components/jira/jira-settings";
import { AutomationIntakeSettings } from "@/components/project/automation-intake-settings";
import { NotSetUp, notSetUp } from "@/components/project/not-set-up";
import { ProjectHome } from "@/components/project/overview/project-home";
import { ProjectExecution } from "@/components/project/project-execution";
import { ProjectFrame } from "@/components/project/project-frame";
import { ProjectSettings } from "@/components/project/project-settings";
import { ProjectTiersSettings } from "@/components/project/project-tiers";
import { RemoveProject } from "@/components/project/remove-project";
import { workHome } from "@/components/project/sections";
import { SessionsTab } from "@/components/project/sessions-tab";
import { ProjectSecuritySettings } from "@/components/security/project-security";
import { ProjectSecurity } from "@/components/security/security-issues";
import { ProjectSonarSettings } from "@/components/sonar/project-sonar";
import { ProjectSpendCard } from "@/components/usage/project-spend-card";
import { WorkPage } from "@/components/work/work-page";
import { useSnapshot } from "@/lib/queries";
import { activeSessions, type SessionView, sessionCounts } from "@/lib/session-filter";

/**
 * The pages of a project that share one address; Automations, Context and Vision are routes.
 * `overview` is the landing page; `issues` the GitHub issues (Jira's tasks for a project linked
 * only to Jira); `jira` the linked Jira space's tasks; `factory` is a factory-mode project's
 * pipeline and controls.
 * `activity` (an earlier page) is kept for old links: it opens Factory or Sessions.
 */
export type ProjectTab =
  | "overview"
  | "issues"
  | "factory"
  | "activity"
  | "sessions"
  | "github"
  | "jira"
  | "security"
  | "settings";

/**
 * A project (§8.4, §9, §13): Overview, Sessions, GitHub and
 * Settings (where the autonomy mode lives) are this page, told apart by `tab`; Automations,
 * Context and Vision are pages of their own.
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
  const project = data?.projects.find((p) => p.id === projectId);
  if (!data || !project) return null;
  const factory = isFactoryMode(project.autonomyMode);
  const jiraOnly = project.kind !== "github" && Boolean(project.jira);
  // The archived list is part of Sessions, whichever tab the address names. Activity (an old
  // address) opens where Work does, and Issues of a project linked only to Jira are its tasks.
  const open: ProjectTab =
    sessionView === "archived"
      ? "sessions"
      : tab === "activity"
        ? workHome(factory)
        : tab === "issues" && jiraOnly
          ? "jira"
          : tab;
  const missing = notSetUp(project, factory, open);
  const active = activeSessions(data.sessions, projectId);

  return (
    <ProjectFrame projectId={projectId} section={open}>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto w-full max-w-6xl space-y-8 px-6 py-6">
          {open === "overview" ? (
            <ProjectHome project={project} />
          ) : missing ? (
            <NotSetUp projectId={projectId} tab={missing} />
          ) : open === "issues" ? (
            <WorkPage project={project} source="github" />
          ) : open === "github" ? (
            <ProjectGithub project={project} showIssues={false} />
          ) : open === "jira" ? (
            <WorkPage project={project} source="jira" />
          ) : open === "security" ? (
            <ProjectSecurity project={project} />
          ) : open === "settings" ? (
            <div className="space-y-10">
              <AutonomyPanel project={project} />
              <AutomationIntakeSettings
                key={`${project.id}:${JSON.stringify(project.automationIntake)}`}
                project={project}
              />
              <ProjectSettings project={project} />
              <ProjectTiersSettings project={project} />
              <ProjectExecution project={project} />
              <ProjectJiraSettings project={project} />
              <ProjectSonarSettings project={project} />
              <ProjectSecuritySettings project={project} />
              <RemoveProject project={project} />
            </div>
          ) : open === "sessions" ? (
            <SessionsTab
              projectId={projectId}
              view={sessionView}
              active={active}
              counts={sessionCounts(data, projectId)}
            />
          ) : open === "factory" ? (
            <div className="space-y-6">
              <FactoryPanel project={project} />
              <ProjectSpendCard projectId={projectId} />
            </div>
          ) : (
            <WorkPage project={project} source="github" />
          )}
        </div>
      </div>
    </ProjectFrame>
  );
}
