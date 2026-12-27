import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The pages of a project, in the order of its tab bar. */
export type ProjectSection =
  /** The Assistant's own page: no tab is open, and the chat is the page. */
  | "assistant"
  /** GitHub issues. */
  | "issues"
  | "requirements"
  /** Product Studio, when the server switched it on. */
  | "studio"
  | "factory"
  | "sessions"
  | "github"
  | "jira"
  | "security"
  | "automations"
  | "context"
  | "vision"
  | "settings";

const TAB_CLASS =
  "-mb-px flex h-9 shrink-0 items-center gap-1.5 border-b-2 border-transparent text-[13px] whitespace-nowrap text-muted-foreground hover:text-foreground pointer-coarse:h-11";
const ACTIVE = "border-primary font-medium text-foreground";

function Count({ children }: { children: ReactNode }) {
  return (
    <span className="text-3xs font-normal text-muted-foreground tabular-nums">{children}</span>
  );
}

/**
 * The project's tab bar (§13). GitHub issues, Jira, Factory, Sessions, Pull requests, Security
 * and Settings are one page of the project with a `tab` in its address; Requirements, Automations, Context and Vision are pages of
 * their own.
 * Counts are the things worth a look: running sessions, automations that are on, documents
 * waiting for review. `actions` sit at the right end, for the open page's own buttons.
 */
export function ProjectTabs({
  projectId,
  section,
  counts,
  factory,
  github = false,
  jira = false,
  security,
  studio = false,
  navHidden = false,
  actions,
}: {
  projectId: string;
  section: ProjectSection;
  counts: { sessions: number; automations: number; context: number };
  /** Factory modes get a Factory tab: the pipeline, its controls and the factory's spend. */
  factory: boolean;
  /** A GitHub project: a GitHub issues tab. */
  github?: boolean;
  /** The project is linked to a Jira space: a Jira tab lists its tasks. */
  jira?: boolean;
  /** The project is linked to Snyk, Wiz or Sonar: a Security tab lists their open issues. */
  security?: boolean;
  /** Product Studio is switched on: a Product Studio tab, right after Sessions. */
  studio?: boolean;
  /** The app's sidebar lists the project's pages (wider screens): only the actions show. */
  navHidden?: boolean;
  actions?: ReactNode;
}) {
  // The open tab is marked for assistive technology too, not just by its underline.
  const mark = (s: ProjectSection) => ({
    className: cn(TAB_CLASS, section === s && ACTIVE),
    "aria-current": section === s ? ("page" as const) : undefined,
  });
  const params = { projectId };
  if (navHidden) {
    if (!actions) return null;
    return (
      <div
        className="flex min-h-9 shrink-0 items-center justify-end gap-1.5 border-b border-border px-4 py-1 sm:px-6"
        data-testid="project-actions"
      >
        {actions}
      </div>
    );
  }
  return (
    <div
      className="flex min-h-9 shrink-0 items-center gap-4 border-b border-border px-4 sm:px-6"
      data-testid="project-tabs"
      data-factory={factory || undefined}
    >
      <nav
        className="flex min-w-0 items-end gap-4 overflow-x-auto scroll-thin"
        aria-label="Project"
      >
        {/* Sessions is the landing page. */}
        <Link to="/projects/$projectId" params={params} search={{}} {...mark("sessions")}>
          Sessions {counts.sessions > 0 && <Count>{counts.sessions}</Count>}
        </Link>
        {studio && (
          <Link to="/projects/$projectId/studio" params={params} {...mark("studio")}>
            Product Studio
          </Link>
        )}
        {/* Also shown when nothing is linked, to say how to link something. */}
        {(github || !jira) && (
          <Link
            to="/projects/$projectId"
            params={params}
            search={{ tab: "issues" }}
            {...mark("issues")}
          >
            GitHub issues
          </Link>
        )}
        {jira && (
          <Link
            to="/projects/$projectId"
            params={params}
            search={{ tab: "jira" }}
            {...mark("jira")}
          >
            Jira
          </Link>
        )}
        {!studio && (
          <Link to="/projects/$projectId/requirements" params={params} {...mark("requirements")}>
            Requirements
          </Link>
        )}
        {factory && (
          <Link
            to="/projects/$projectId"
            params={params}
            search={{ tab: "factory" }}
            {...mark("factory")}
          >
            Factory
          </Link>
        )}
        <Link
          to="/projects/$projectId"
          params={params}
          search={{ tab: "github" }}
          {...mark("github")}
        >
          Pull requests
        </Link>
        {security && (
          <Link
            to="/projects/$projectId"
            params={params}
            search={{ tab: "security" }}
            {...mark("security")}
          >
            Security
          </Link>
        )}
        <Link to="/projects/$projectId/automations" params={params} {...mark("automations")}>
          Automations {counts.automations > 0 && <Count>{counts.automations} on</Count>}
        </Link>
        <Link to="/projects/$projectId/context" params={params} {...mark("context")}>
          Context {counts.context > 0 && <Count>{counts.context} to review</Count>}
        </Link>
        {!studio && (
          <Link to="/projects/$projectId/vision" params={params} {...mark("vision")}>
            Vision
          </Link>
        )}
        <Link
          to="/projects/$projectId"
          params={params}
          search={{ tab: "settings" }}
          {...mark("settings")}
        >
          Settings
        </Link>
      </nav>
      {actions && <div className="ml-auto flex shrink-0 items-center gap-1.5 py-1">{actions}</div>}
    </div>
  );
}
