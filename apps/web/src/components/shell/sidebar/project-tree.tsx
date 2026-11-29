import { Link } from "@tanstack/react-router";
import { FolderPlus, Pin, Plus } from "lucide-react";
import { SectionLabel } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { splitPinned } from "@/lib/project-order";
import { useSnapshot } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { rowBase } from "./nav-row";
import { SortableProjectGroup } from "./project-list";

/**
 * Every project with its sessions beneath it (§13): a Pinned group, then the rest, each sortable
 * by drag or from the row menu. It fills the phone drawer and the desktop project switcher.
 *
 * The scroll area wraps its content in a `display: table` box that grows to the widest row, which
 * stops `truncate` from ever applying. A block box keeps rows at the container's width, so titles
 * end in an ellipsis and trailing details stay visible.
 */
export function ProjectTree({ className }: { className?: string }) {
  const { data } = useSnapshot();
  const openAddProject = useUiStore((s) => s.setAddProjectOpen);
  const { pinned, others } = splitPinned(data?.projects ?? []);

  return (
    <ScrollArea
      data-testid="sidebar-projects"
      className={cn("min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!", className)}
    >
      <div className="flex min-w-0 flex-col gap-1 px-3 pb-3">
        {pinned.length > 0 && (
          <section aria-label="Pinned projects" className="flex flex-col gap-1">
            <div className="flex h-7 items-center gap-1.5 pt-1 pl-2">
              <Pin className="size-3 text-muted-foreground/70" />
              <SectionLabel>Pinned</SectionLabel>
            </div>
            <SortableProjectGroup
              projects={pinned}
              sessions={data?.sessions ?? []}
              label="Pinned"
            />
          </section>
        )}
        <section aria-label="Projects" className="flex flex-col gap-1">
          <div className={cn("flex h-7 items-center pl-2", pinned.length > 0 && "mt-2")}>
            <SectionLabel>Projects</SectionLabel>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="ml-auto text-muted-foreground"
                  aria-label="Add project"
                  onClick={() => openAddProject(true)}
                >
                  <Plus />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Add a project</TooltipContent>
            </Tooltip>
          </div>
          <SortableProjectGroup
            projects={others}
            sessions={data?.sessions ?? []}
            label="Projects"
          />
        </section>
        {data && data.projects.length === 0 && (
          <button
            type="button"
            onClick={() => openAddProject(true)}
            className={cn(rowBase, "text-muted-foreground")}
          >
            <FolderPlus className="size-4" /> Add your first project
          </button>
        )}
        {data && (
          <Link
            to="/setup"
            className="mt-2 px-2 text-3xs text-muted-foreground/60 hover:text-muted-foreground"
          >
            Run first-time setup again
          </Link>
        )}
      </div>
    </ScrollArea>
  );
}
