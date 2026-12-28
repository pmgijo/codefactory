import { isFactoryMode, type Project } from "@codefactory/contracts";
import { Link, type LinkProps, useRouterState } from "@tanstack/react-router";
import {
  Bot,
  CircleDot,
  Compass,
  Factory,
  FolderSearch,
  GitPullRequest,
  Layers,
  LayoutList,
  Library,
  ListChecks,
  MessagesSquare,
  Settings2,
  ShieldAlert,
  Sparkles,
  SquareKanban,
  Target,
  Workflow,
} from "lucide-react";
import type { ReactNode } from "react";
import { useAutomations } from "@/lib/automations";
import { useContextDrafts } from "@/lib/context";
import { useSnapshotData } from "@/lib/queries";
import { activeSessions } from "@/lib/session-filter";
import { useStudioEnabled } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { rowActive, rowBase } from "./nav-row";

/** A sidebar link with its icon; `active` marks the page on screen. */
export function SideLink({
  link,
  active,
  icon,
  children,
  after,
}: {
  link: LinkProps;
  active: boolean;
  icon: ReactNode;
  children: ReactNode;
  after?: ReactNode;
}) {
  return (
    <Link
      {...link}
      aria-current={active ? "page" : undefined}
      className={cn(rowBase, active && rowActive)}
    >
      <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-3.5">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {after}
    </Link>
  );
}

/** A small section heading with a coloured mark: amber for engineering, violet for product. */
function Section({ label, mark, children }: { label: string; mark: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-px">
      <div className="flex h-7 items-center gap-1.5 px-2 text-2xs font-medium text-muted-foreground">
        <span className={cn("size-1.5 rounded-[2px]", mark)} aria-hidden="true" />
        {label}
      </div>
      {children}
    </div>
  );
}

const Count = ({ children }: { children: ReactNode }) => (
  <span className="text-2xs text-muted-foreground tabular-nums">{children}</span>
);

/**
 * Every page of a project, in the sidebar (§13): Product Studio's first when it's switched on,
 * then the project's own tabs (Sessions, issues, Requirements, Factory, Pull requests, Security,
 * Automations, Context, Vision, Assistant, Settings), with the counts worth a look. With Studio
 * on, Requirements and Vision are left out: Studio's Sources, Backlog and vision cover them.
 */
export function ProjectNav({ project }: { project: Project }) {
  const location = useRouterState({ select: (s) => s.location });
  const studio = useStudioEnabled();
  const sessions = useSnapshotData((s) => activeSessions(s.sessions, project.id).length, 0);
  const automations =
    useAutomations(project.id).data?.automations.filter((a) => a.states[0]?.enabled).length ?? 0;
  const toReview = useContextDrafts(project.id).data?.drafts.length ?? 0;
  const base = `/projects/${encodeURIComponent(project.id)}`;
  const path = location.pathname;
  const search = location.search as { tab?: string; page?: string };
  const params = { projectId: project.id };
  const factory = isFactoryMode(project.autonomyMode);
  const github = project.kind === "github";
  const jira = Boolean(project.jira);
  const security = Boolean(project.security || project.sonar);
  const tab = search.tab === "activity" ? (factory ? "factory" : undefined) : search.tab;
  const tabActive = (t: string | undefined) => path === base && tab === t;
  const studioActive = (pages: string[]) =>
    path === `${base}/studio` && pages.includes(search.page ?? "");
  return (
    <nav aria-label="Project" className="flex flex-col gap-3" data-testid="sidebar-project-nav">
      {studio && (
        <Section label="Product" mark="bg-violet-400">
          <SideLink
            link={{ to: "/projects/$projectId/studio", params, search: { page: "current" } }}
            active={studioActive(["current"])}
            icon={<Layers />}
          >
            Current state
          </SideLink>
          <SideLink
            link={{ to: "/projects/$projectId/studio", params, search: { page: "vision" } }}
            active={studioActive(["vision"])}
            icon={<Compass />}
          >
            Product vision
          </SideLink>
          <SideLink
            link={{ to: "/projects/$projectId/studio", params, search: { page: "sources" } }}
            active={studioActive(["sources", "evidence"])}
            icon={<FolderSearch />}
          >
            Sources
          </SideLink>
          <SideLink
            link={{ to: "/projects/$projectId/studio", params, search: { page: "synthesize" } }}
            active={studioActive(["synthesize", "scans"])}
            icon={<Sparkles />}
          >
            Synthesize
          </SideLink>
          <SideLink
            link={{ to: "/projects/$projectId/studio", params, search: { page: "review" } }}
            active={studioActive(["review"])}
            icon={<ListChecks />}
          >
            Review
          </SideLink>
          <SideLink
            link={{ to: "/projects/$projectId/studio", params, search: { page: "backlog" } }}
            active={studioActive(["backlog"])}
            icon={<LayoutList />}
          >
            Backlog
          </SideLink>
          <SideLink
            link={{ to: "/projects/$projectId/studio", params, search: { page: "settings" } }}
            active={studioActive(["settings"])}
            icon={<Settings2 />}
          >
            Studio settings
          </SideLink>
        </Section>
      )}
      <Section label="Engineering" mark="bg-primary">
        <SideLink
          link={{ to: "/projects/$projectId", params, search: {} }}
          active={tabActive(undefined)}
          icon={<MessagesSquare />}
          after={sessions > 0 && <Count>{sessions}</Count>}
        >
          Sessions
        </SideLink>
        {(github || !jira) && (
          <SideLink
            link={{ to: "/projects/$projectId", params, search: { tab: "issues" } }}
            active={tabActive("issues")}
            icon={<CircleDot />}
          >
            GitHub issues
          </SideLink>
        )}
        {jira && (
          <SideLink
            link={{ to: "/projects/$projectId", params, search: { tab: "jira" } }}
            active={tabActive("jira")}
            icon={<SquareKanban />}
          >
            Jira
          </SideLink>
        )}
        {/* With Product Studio on, its Sources and Backlog take the place of Requirements. */}
        {!studio && (
          <SideLink
            link={{ to: "/projects/$projectId/requirements", params }}
            active={path.startsWith(`${base}/requirements`)}
            icon={<ListChecks />}
          >
            Requirements
          </SideLink>
        )}
        {factory && (
          <SideLink
            link={{ to: "/projects/$projectId", params, search: { tab: "factory" } }}
            active={tabActive("factory")}
            icon={<Factory />}
          >
            Factory
          </SideLink>
        )}
        <SideLink
          link={{ to: "/projects/$projectId", params, search: { tab: "github" } }}
          active={tabActive("github")}
          icon={<GitPullRequest />}
        >
          Pull requests
        </SideLink>
        {security && (
          <SideLink
            link={{ to: "/projects/$projectId", params, search: { tab: "security" } }}
            active={tabActive("security")}
            icon={<ShieldAlert />}
          >
            Security
          </SideLink>
        )}
        <SideLink
          link={{ to: "/projects/$projectId/automations", params }}
          active={path.startsWith(`${base}/automations`)}
          icon={<Workflow />}
          after={automations > 0 && <Count>{automations} on</Count>}
        >
          Automations
        </SideLink>
        <SideLink
          link={{ to: "/projects/$projectId/context", params }}
          active={path.startsWith(`${base}/context`)}
          icon={<Library />}
          after={toReview > 0 && <Count>{toReview} to review</Count>}
        >
          Context
        </SideLink>
        {/* Product vision is the same file, so the Vision link shows only without Studio. */}
        {!studio && (
          <SideLink
            link={{ to: "/projects/$projectId/vision", params }}
            active={path === `${base}/vision`}
            icon={<Target />}
          >
            Vision
          </SideLink>
        )}
        <SideLink
          link={{ to: "/projects/$projectId/pm", params }}
          active={path === `${base}/pm`}
          icon={<Bot />}
        >
          Assistant
        </SideLink>
        <SideLink
          link={{ to: "/projects/$projectId", params, search: { tab: "settings" } }}
          active={tabActive("settings")}
          icon={<Settings2 />}
        >
          Settings
        </SideLink>
      </Section>
    </nav>
  );
}
