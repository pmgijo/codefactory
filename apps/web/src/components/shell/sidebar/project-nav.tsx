import { isFactoryMode, type Project } from "@codefactory/contracts";
import { Link, type LinkProps, useRouterState } from "@tanstack/react-router";
import {
  BookOpen,
  CircleDot,
  Factory,
  FlaskConical,
  GitCompareArrows,
  GitPullRequest,
  Hammer,
  Layers,
  LayoutDashboard,
  LayoutList,
  ListChecks,
  Map as MapIcon,
  MessagesSquare,
  Settings,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  SquareKanban,
  Workflow,
} from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { groupTabs } from "@/components/project/project-tabs";
import { groupOf, sectionAt } from "@/components/project/sections";
import { useContextDrafts } from "@/lib/context";
import { useEvals } from "@/lib/evals";
import { useOverview } from "@/lib/overview";
import { useSnapshotData } from "@/lib/queries";
import { activeSessions, openSessions } from "@/lib/session-filter";
import { useStudio, useStudioEnabled } from "@/lib/studio";
import { phaseActivity, type StudioActivity } from "@/lib/studio-activity";
import { cn } from "@/lib/utils";
import { areaGroup, childGroup, rowActive, rowBase, treeBranch } from "./nav-row";
import { ProjectSessions } from "./project-sessions";

/** Product Studio's steps, in order; Discovery holds three pages. */
const STUDIO_STEPS = [
  {
    label: "Discovery",
    page: "vision",
    pages: ["vision", "current", "sources", "evidence"],
    icon: Layers,
  },
  { label: "Gap analysis", page: "parity", pages: ["parity"], icon: GitCompareArrows },
  {
    label: "Plan",
    page: "synthesize",
    pages: ["synthesize", "scans"],
    icon: MapIcon,
  },
  { label: "Decisions", page: "review", pages: ["review"], icon: ListChecks },
  { label: "Backlog", page: "backlog", pages: ["backlog"], icon: LayoutList },
] as const;

/** Each Work and Setup page's icon in the sidebar. */
const WORK_ICON: Record<string, ReactNode> = {
  Sessions: <MessagesSquare />,
  Factory: <Factory />,
  "Pull requests": <GitPullRequest />,
  "GitHub issues": <CircleDot />,
  Jira: <SquareKanban />,
  Security: <ShieldCheck />,
  Automations: <Workflow />,
  Context: <BookOpen />,
  Settings: <Settings />,
};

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

/** An area of the project's tree, with a coloured mark: amber for engineering, violet for product. */
function Area({
  label,
  mark,
  after,
  children,
}: {
  label: string;
  mark: string;
  after?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className={treeBranch}>
      <div className="flex h-7 items-center gap-1.5 px-2 text-[13px] font-medium pointer-coarse:h-10">
        <span className={cn("size-1.5 rounded-[2px]", mark)} aria-hidden="true" />
        {label}
        {after && <span className="ml-auto flex items-center pr-0.5">{after}</span>}
      </div>
      <div className={areaGroup}>{children}</div>
    </section>
  );
}

/** The heading of a group of pages inside an area. */
const GroupLabel = ({ children }: { children: ReactNode }) => (
  <div className="flex h-6 items-center px-2 text-2xs font-medium text-muted-foreground">
    {children}
  </div>
);

/** A quiet dot for work going on in the background (or stopped on an error), its words on hover. */
function ActivityDot({ activity }: { activity: StudioActivity | null }) {
  if (!activity) return null;
  const failed = activity.state === "failed";
  return (
    <span
      role="img"
      aria-label={activity.text}
      title={activity.text}
      data-testid="sidebar-studio-activity"
      className="relative flex size-2 shrink-0 items-center justify-center"
    >
      {!failed && (
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/50 motion-reduce:animate-none" />
      )}
      <span
        className={cn("relative size-1.5 rounded-full", failed ? "bg-status-failed" : "bg-primary")}
      />
    </span>
  );
}

const Count = ({ children }: { children: ReactNode }) => (
  <span className="text-2xs text-muted-foreground tabular-nums">{children}</span>
);

/**
 * A project's entries in the sidebar (§13), as the branches of a tree under its name: its
 * Overview, then **Product** (Product Studio's steps, when it's switched on) and **Engineering**,
 * which holds Work (Sessions, Factory, Pull requests, GitHub issues, Jira, Security, Automations)
 * and Setup (Context, Settings).
 * The sessions going on now are listed under Sessions, so each is one click away.
 * With Studio off, Requirements joins Work and Vision joins Setup, as they were before it.
 */
export function ProjectNav({ project }: { project: Project }) {
  const location = useRouterState({ select: (s) => s.location });
  const studio = useStudioEnabled();
  const sessions = useSnapshotData((s) => activeSessions(s.sessions, project.id).length, 0);
  const onScreen = /^\/sessions\/([^/]+)/.exec(location.pathname)?.[1];
  const open = useSnapshotData((s) => openSessions(s.sessions, project.id, onScreen), []);
  const decisions =
    useOverview().data?.projects.find((p) => p.projectId === project.id)?.analysis?.decisions ?? 0;
  const toReview = useContextDrafts(project.id).data?.drafts.length ?? 0;
  const base = `/projects/${encodeURIComponent(project.id)}`;
  const path = location.pathname;
  const search = location.search as { tab?: string; page?: string; archived?: boolean };
  const params = { projectId: project.id };
  const factory = isFactoryMode(project.autonomyMode);
  const section = sectionAt(path, base, search, factory);
  const group = section && groupOf(section);
  const view = useStudio(project.id, studio).data;
  const evalsRunning = useEvals(project.id, studio).data?.running ?? false;
  // The same work as the dots in the row over Studio's pages: the compare on Gap analysis.
  const phases = phaseActivity(view);
  const activity: Record<string, StudioActivity | null> = {
    vision: phases.understand ?? null,
    parity: phases.parity ?? null,
    synthesize: phases.compare ?? null,
  };
  const studioActive = (pages: readonly string[]) =>
    path === `${base}/studio` && pages.includes(search.page ?? "");
  return (
    <nav aria-label="Project" className="flex flex-col" data-testid="sidebar-project-nav">
      <div className={treeBranch}>
        <SideLink
          link={{ to: "/projects/$projectId", params, search: {} }}
          active={section === "overview"}
          icon={<LayoutDashboard />}
        >
          Overview
        </SideLink>
      </div>
      {studio && (
        <Area label="Product" mark="bg-violet-400">
          {STUDIO_STEPS.map((step) => (
            <SideLink
              key={step.page}
              link={{ to: "/projects/$projectId/studio", params, search: { page: step.page } }}
              active={studioActive(step.pages)}
              icon={<step.icon />}
              after={
                step.page === "review" ? (
                  decisions > 0 && <Count>{decisions}</Count>
                ) : (
                  <ActivityDot activity={activity[step.page] ?? null} />
                )
              }
            >
              {step.label}
            </SideLink>
          ))}
          <SideLink
            link={{ to: "/projects/$projectId/studio", params, search: { page: "settings" } }}
            active={studioActive(["settings"])}
            icon={<Settings2 />}
          >
            Studio settings
          </SideLink>
          <SideLink
            link={{ to: "/evals", search: { project: project.id } }}
            active={path === "/evals" && (search as { project?: string }).project === project.id}
            icon={<FlaskConical />}
            after={
              <ActivityDot
                activity={evalsRunning ? { state: "working", text: "Evals are running" } : null}
              />
            }
          >
            Evals
          </SideLink>
        </Area>
      )}
      <Area label="Engineering" mark="bg-primary">
        <GroupLabel>Work</GroupLabel>
        {groupTabs(
          project.id,
          group === "work" && section ? section : "sessions",
          {
            sessions,
            automations: 0,
            context: toReview,
          },
          studio,
        ).map((t) => (
          <Fragment key={t.label}>
            <SideLink
              link={t.link}
              active={group === "work" && t.on}
              icon={WORK_ICON[t.label] ?? <Hammer />}
              after={t.count !== undefined && <Count>{t.count}</Count>}
            >
              {t.label}
            </SideLink>
            {t.label === "Sessions" && open.length > 0 && (
              <div className={childGroup} data-testid="sidebar-open-sessions">
                <ProjectSessions sessions={open} slim />
              </div>
            )}
          </Fragment>
        ))}
        <GroupLabel>Setup</GroupLabel>
        {groupTabs(
          project.id,
          group === "setup" && section ? section : "context",
          {
            sessions,
            automations: 0,
            context: toReview,
          },
          studio,
        ).map((t) => (
          <SideLink
            key={t.label}
            link={t.link}
            active={group === "setup" && t.on}
            icon={WORK_ICON[t.label] ?? <SlidersHorizontal />}
            after={t.count !== undefined && <Count>{t.count}</Count>}
          >
            {t.label}
          </SideLink>
        ))}
      </Area>
    </nav>
  );
}
