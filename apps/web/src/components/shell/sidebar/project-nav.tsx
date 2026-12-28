import { isFactoryMode, type Project } from "@codefactory/contracts";
import { Link, type LinkProps, useRouterState } from "@tanstack/react-router";
import {
  GitCompareArrows,
  Hammer,
  Layers,
  LayoutDashboard,
  LayoutList,
  ListChecks,
  Settings2,
  SlidersHorizontal,
} from "lucide-react";
import type { ReactNode } from "react";
import { groupOf, sectionAt, workHome } from "@/components/project/sections";
import { useContextDrafts } from "@/lib/context";
import { useOverview } from "@/lib/overview";
import { useSnapshotData } from "@/lib/queries";
import { activeSessions } from "@/lib/session-filter";
import { cn } from "@/lib/utils";
import { rowActive, rowBase } from "./nav-row";

/** Product Studio's four steps, in order; Discovery holds three pages. */
const STUDIO_STEPS = [
  {
    label: "Discovery",
    page: "current",
    pages: ["current", "vision", "sources", "evidence"],
    icon: Layers,
  },
  {
    label: "Gap analysis",
    page: "synthesize",
    pages: ["synthesize", "scans"],
    icon: GitCompareArrows,
  },
  { label: "Decisions", page: "review", pages: ["review"], icon: ListChecks },
  { label: "Backlog", page: "backlog", pages: ["backlog"], icon: LayoutList },
] as const;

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
 * A project's entries in the sidebar (§13): its Overview, Product Studio's steps,
 * then two for engineering, each one page with tabs: **Work** (GitHub issues, Jira, Sessions,
 * Factory, Pull requests, Security, Automations) and **Setup** (Context, Settings).
 */
export function ProjectNav({ project }: { project: Project }) {
  const location = useRouterState({ select: (s) => s.location });
  const sessions = useSnapshotData((s) => activeSessions(s.sessions, project.id).length, 0);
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
  const studioActive = (pages: readonly string[]) =>
    path === `${base}/studio` && pages.includes(search.page ?? "");
  return (
    <nav aria-label="Project" className="flex flex-col gap-3" data-testid="sidebar-project-nav">
      <SideLink
        link={{ to: "/projects/$projectId", params, search: {} }}
        active={section === "overview"}
        icon={<LayoutDashboard />}
      >
        Overview
      </SideLink>
      <Section label="Product" mark="bg-violet-400">
        {STUDIO_STEPS.map((step) => (
          <SideLink
            key={step.page}
            link={{ to: "/projects/$projectId/studio", params, search: { page: step.page } }}
            active={studioActive(step.pages)}
            icon={<step.icon />}
            after={step.page === "review" && decisions > 0 && <Count>{decisions}</Count>}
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
      </Section>
      <Section label="Engineering" mark="bg-primary">
        <SideLink
          link={{ to: "/projects/$projectId", params, search: { tab: workHome(factory) } }}
          active={group === "work"}
          icon={<Hammer />}
          after={sessions > 0 && <Count>{sessions}</Count>}
        >
          Work
        </SideLink>
        <SideLink
          link={{ to: "/projects/$projectId/context", params }}
          active={group === "setup"}
          icon={<SlidersHorizontal />}
          after={toReview > 0 && <Count>{toReview} to review</Count>}
        >
          Setup
        </SideLink>
      </Section>
    </nav>
  );
}
