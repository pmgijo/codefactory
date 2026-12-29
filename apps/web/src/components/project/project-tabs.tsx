import { Link, type LinkProps } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";
import { useStudioEnabled } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { groupOf, type ProjectSection, workHome } from "./sections";

const TAB_CLASS =
  "-mb-px flex h-9 flex-auto shrink-0 items-center justify-center gap-1.5 border-b-2 px-3 border-transparent text-[13px] whitespace-nowrap text-muted-foreground hover:text-foreground pointer-coarse:h-11";
const ACTIVE = "border-primary font-medium text-foreground";
// Work's and Setup's tabs: the open one is filled like Product Studio's open step. They are pages,
// not steps, so none is ever ticked or green.
const PAGE_CLASS =
  "flex h-7 flex-auto shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-xs whitespace-nowrap text-muted-foreground transition-colors pointer-coarse:h-9";
const PAGE_ACTIVE = "bg-primary/35 font-semibold text-foreground";

export interface Tab {
  label: string;
  link: LinkProps;
  on: boolean;
  count?: string | number;
}

/** The tabs of Work or Setup; none for a page outside them. */
export function groupTabs(
  projectId: string,
  section: ProjectSection,
  counts: { sessions: number; automations: number; context: number },
  /** Product Studio is switched on: its pages take the place of Requirements and Vision. */
  studio: boolean,
): Tab[] {
  const params = { projectId };
  const group = groupOf(section);
  const page = (
    label: string,
    tab: "issues" | "jira" | "sessions" | "factory" | "github" | "security",
  ): Tab => ({
    label,
    link: { to: "/projects/$projectId", params, search: { tab } },
    on: section === tab,
  });
  if (group === "work") {
    // The same tabs for every project: one with nothing connected says how to set it up.
    // What's being built first, then where the work comes from, then what runs by itself.
    return [
      { ...page("Sessions", "sessions"), count: counts.sessions || undefined },
      page("Factory", "factory"),
      page("Pull requests", "github"),
      page("GitHub issues", "issues"),
      page("Jira", "jira"),
      ...(studio
        ? []
        : [
            {
              label: "Requirements",
              link: { to: "/projects/$projectId/requirements", params },
              on: section === "requirements",
            } satisfies Tab,
          ]),
      page("Security", "security"),
      {
        label: "Automations",
        link: { to: "/projects/$projectId/automations", params },
        on: section === "automations",
        count: counts.automations ? `${counts.automations} on` : undefined,
      },
    ];
  }
  if (group === "setup") {
    return [
      {
        label: "Context",
        link: { to: "/projects/$projectId/context", params },
        on: section === "context",
        count: counts.context ? `${counts.context} to review` : undefined,
      },
      ...(studio
        ? []
        : [
            {
              label: "Vision",
              link: { to: "/projects/$projectId/vision", params },
              on: section === "vision",
            } satisfies Tab,
          ]),
      {
        label: "Settings",
        link: { to: "/projects/$projectId", params, search: { tab: "settings" } },
        on: section === "settings",
      },
    ];
  }
  return [];
}

/** The project's own entries, for phones, where the left panel is behind a menu button. */
function mainTabs(
  projectId: string,
  section: ProjectSection,
  factory: boolean,
  studio: boolean,
): Tab[] {
  const params = { projectId };
  const group = groupOf(section);
  return [
    {
      label: "Overview",
      link: { to: "/projects/$projectId", params, search: {} },
      on: section === "overview",
    },
    ...(studio
      ? [
          {
            label: "Product Studio",
            link: { to: "/projects/$projectId/studio", params },
            on: section === "studio",
          } satisfies Tab,
        ]
      : []),
    {
      label: "Work",
      link: { to: "/projects/$projectId", params, search: { tab: workHome(factory) } },
      on: group === "work",
    },
    {
      label: "Setup",
      link: { to: "/projects/$projectId/context", params },
      on: group === "setup",
    },
  ];
}

function TabRow({
  label,
  tabs,
  testId,
  filled = false,
}: {
  label: string;
  tabs: Tab[];
  testId: string;
  /** The open tab is filled instead of underlined. */
  filled?: boolean;
}) {
  // On a phone the row scrolls, so the open tab is brought into sight.
  const nav = useRef<HTMLElement>(null);
  const on = tabs.find((t) => t.on)?.label;
  useEffect(() => {
    const row = nav.current;
    const tab = on ? row?.querySelector<HTMLElement>("[aria-current=page]") : null;
    if (row && tab) row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  }, [on]);
  return (
    <div
      className="flex min-h-9 shrink-0 items-center gap-4 border-b border-border px-4 sm:px-6"
      data-testid={testId}
    >
      <nav
        ref={nav}
        className={cn(
          "relative flex min-w-0 flex-1 overflow-x-auto scroll-thin",
          filled ? "items-center gap-1 py-1.5" : "items-end",
        )}
        aria-label={label}
      >
        {tabs.map((t) => (
          <Link
            key={t.label}
            {...t.link}
            className={
              filled
                ? cn(PAGE_CLASS, t.on ? PAGE_ACTIVE : "hover:bg-accent hover:text-foreground")
                : cn(TAB_CLASS, t.on && ACTIVE)
            }
            aria-current={t.on ? "page" : undefined}
          >
            {t.label}{" "}
            {t.count !== undefined && (
              <span className="text-3xs font-normal text-muted-foreground tabular-nums">
                {t.count}
              </span>
            )}
          </Link>
        ))}
      </nav>
    </div>
  );
}

/**
 * The tabs over a project's page (§13): those of Work (GitHub issues, Jira, Sessions,
 * Factory, Pull requests, Security, Automations) or Setup (Context, Settings), whichever the page is in. On phones a row
 * with the project's own entries comes first, since the left panel is behind a menu button there.
 * `actions` are the open page's own buttons, in a row under the tabs, so the tabs keep the whole
 * width.
 */
export function ProjectTabs({
  projectId,
  section,
  counts,
  factory,
  navHidden = false,
  lead,
  actions,
}: {
  projectId: string;
  section: ProjectSection;
  counts: { sessions: number; automations: number; context: number };
  /** A factory mode: Work opens on the factory. */
  factory: boolean;
  /** The app's sidebar lists the project's entries (wider screens). */
  navHidden?: boolean;
  /** Shown right above the tabs of Work or Setup. */
  lead?: ReactNode;
  actions?: ReactNode;
}) {
  const studio = useStudioEnabled();
  const tabs = groupTabs(projectId, section, counts, studio);
  return (
    <>
      {!navHidden && (
        <TabRow
          label="Project"
          tabs={mainTabs(projectId, section, factory, studio)}
          testId="project-tabs"
        />
      )}
      {lead}
      {/* The sidebar lists these pages on wider screens; phones get them as tabs. */}
      {tabs.length > 0 && !navHidden && (
        <TabRow
          label={groupOf(section) === "work" ? "Work" : "Setup"}
          tabs={tabs}
          testId="group-tabs"
          filled
        />
      )}
      {actions && (
        <div
          className="flex min-h-9 shrink-0 flex-wrap items-center justify-end gap-1.5 border-b border-border px-4 py-1 sm:px-6"
          data-testid="project-actions"
        >
          {actions}
        </div>
      )}
    </>
  );
}
