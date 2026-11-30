import { useRouterState } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { useEffect } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSnapshot } from "@/lib/queries";
import { formatCombo, shortcut } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useLayoutStore } from "@/stores/layout";
import { useUiStore } from "@/stores/ui";
import { ProjectTile } from "../sidebar/project-group";
import { ProjectTree } from "../sidebar/project-tree";
import { barItem, barItemActive } from "./bar-item";
import { useCurrentProject } from "./use-current-project";

/**
 * The project switcher in the top bar: the current project's name, and on click every project
 * with its sessions under it (the same tree the phone drawer shows). It closes when you go
 * somewhere, and opens with the current project expanded so its sessions are in view.
 */
export function ProjectSwitcher() {
  const open = useUiStore((s) => s.projectsOpen);
  const setOpen = useUiStore((s) => s.setProjectsOpen);
  const project = useCurrentProject();
  const { data } = useSnapshot();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const waiting = data?.sessions.some((s) => s.role === "agent" && s.status === "waiting");

  // biome-ignore lint/correctness/useExhaustiveDependencies: close on every navigation
  useEffect(() => {
    setOpen(false);
  }, [pathname, setOpen]);

  const onOpenChange = (next: boolean) => {
    if (next && project) useLayoutStore.getState().toggleProject(project.id, true);
    setOpen(next);
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {/* A title, not a tooltip: focus returns here when the menu closes, and a tooltip would
          then cover the session strip right under it. */}
      <PopoverTrigger
        data-testid="project-switcher-trigger"
        aria-label={project ? `Project: ${project.name}. Switch project` : "Projects"}
        title={`Projects and sessions (${formatCombo(shortcut("projects").combo)})`}
        className={cn(barItem, "max-w-[16rem]", project && barItemActive)}
      >
        {project ? <ProjectTile project={project} /> : null}
        <span className="truncate">{project ? project.name : "Projects"}</span>
        {!project && waiting && <span className="size-1.5 rounded-full bg-status-waiting" />}
        <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        // Focus the menu itself, not its first button: that one shows a tooltip over the search box.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        tabIndex={-1}
        data-testid="project-switcher"
        className="w-[min(24rem,94vw)] gap-0 bg-sidebar p-0 pt-2 text-sidebar-foreground"
      >
        {/* The cap sits on the scroll area and its viewport inherits it: a `height: 100%`
            viewport inside a popover that only has a max-height never gets a height to scroll
            in, and clipped every project below the window's edge. */}
        <ProjectTree className="max-h-[min(78dvh,680px)] [&_[data-slot=scroll-area-viewport]]:max-h-[inherit]" />
      </PopoverContent>
    </Popover>
  );
}
