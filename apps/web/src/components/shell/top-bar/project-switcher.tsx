import type { Project } from "@codefactory/contracts";
import { useRouterState } from "@tanstack/react-router";
import { ChevronDown, PanelLeft, PanelLeftClose, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSnapshot } from "@/lib/queries";
import { formatCombo, shortcut } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useViewport } from "@/lib/viewport";
import { useLayoutStore } from "@/stores/layout";
import { useUiStore } from "@/stores/ui";
import { ProjectTile } from "../sidebar/project-group";
import { barItem, barItemActive } from "./bar-item";
import { SwitcherList } from "./switcher-list";
import { useCurrentProject } from "./use-current-project";

/** A small header button with its name as a native title (a tooltip would cover the search). */
function HeaderButton({
  label,
  onClick,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className="text-muted-foreground aria-pressed:text-foreground"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/**
 * Focus for an opening switcher: the search box, or else the current (or first) project's row;
 * and the current project scrolled into view.
 */
function focusIn(root: HTMLElement) {
  root.querySelector("[data-current]")?.scrollIntoView?.({ block: "nearest" });
  const target =
    root.querySelector<HTMLElement>("[data-switcher-search]") ??
    root.querySelector<HTMLElement>("[data-current] [data-nav-row]") ??
    root.querySelector<HTMLElement>("[data-nav-row]") ??
    root;
  target.focus({ preventScroll: true });
}

/**
 * The project switcher in the top bar: the current project's name, and on click every project
 * as one row, with search once there are several. The header pins the project tree as a side
 * panel instead (it stays pinned in this browser); the switcher keeps working beside it as a
 * quick jump list. It closes when you go somewhere, and focus returns to the trigger.
 */
export function ProjectSwitcher({
  className,
  shown,
}: {
  className?: string;
  /** The project named on the button, when it isn't the one on screen (the sidebar's last one). */
  shown?: Project;
} = {}) {
  const open = useUiStore((s) => s.projectsOpen);
  const setOpen = useUiStore((s) => s.setProjectsOpen);
  const openAddProject = useUiStore((s) => s.setAddProjectOpen);
  const pinned = useLayoutStore((s) => s.projectsPinned);
  const setPinned = useLayoutStore((s) => s.setProjectsPinned);
  const { drawerNav } = useViewport();
  const current = useCurrentProject();
  const project = shown ?? current;
  const { data } = useSnapshot();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const waiting = data?.sessions.some((s) => s.role === "agent" && s.status === "waiting");

  // biome-ignore lint/correctness/useExhaustiveDependencies: close on every navigation
  useEffect(() => {
    setOpen(false);
  }, [pathname, setOpen]);
  // Each opening starts with an empty search. Content that is still fading out keeps its
  // focus and, opened again, gets no mount event: focus moves out and in here as well.
  useEffect(() => {
    const root = content.current;
    if (open) {
      if (root) focusIn(root);
      return;
    }
    setQuery("");
    if (root?.contains(document.activeElement)) trigger.current?.focus();
  }, [open]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        ref={trigger}
        data-testid="project-switcher-trigger"
        aria-label={project ? `Project: ${project.name}. Switch project` : "Projects"}
        title={`Projects and sessions (${formatCombo(shortcut("projects").combo)})`}
        className={cn(barItem, "max-w-[16rem]", project && barItemActive, className)}
      >
        {project ? <ProjectTile project={project} /> : null}
        <span className="truncate">{project ? project.name : "Projects"}</span>
        {!project && waiting && <span className="size-1.5 rounded-full bg-status-waiting" />}
        <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          focusIn(event.currentTarget as HTMLElement);
        }}
        // Escape clears the search first, then closes.
        onEscapeKeyDown={(event) => {
          if (!query) return;
          event.preventDefault();
          setQuery("");
          search.current?.focus();
        }}
        ref={content}
        tabIndex={-1}
        data-testid="project-switcher"
        aria-label="Projects"
        className="w-[min(24rem,94vw)] gap-0 bg-sidebar p-0 text-sidebar-foreground"
      >
        <div className="flex h-10 shrink-0 items-center gap-0.5 pr-2 pl-4">
          <span className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
            Projects
          </span>
          <span className="ml-auto" />
          <HeaderButton label="Add a project" onClick={() => openAddProject(true)}>
            <Plus />
          </HeaderButton>
          {!drawerNav && (
            <HeaderButton
              label={pinned ? "Close the projects side panel" : "Pin projects as a side panel"}
              pressed={pinned}
              onClick={() => {
                setPinned(!pinned);
                if (!pinned) setOpen(false);
              }}
            >
              {pinned ? <PanelLeftClose /> : <PanelLeft />}
            </HeaderButton>
          )}
        </div>
        <SwitcherList
          current={project}
          query={query}
          onQuery={setQuery}
          onClose={() => setOpen(false)}
          searchRef={search}
        />
      </PopoverContent>
    </Popover>
  );
}
