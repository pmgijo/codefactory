import type { Project, Session } from "@codefactory/contracts";
import { useNavigate } from "@tanstack/react-router";
import { FolderPlus, Pin, Search } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { SectionLabel } from "@/components/common/bits";
import { ScrollArea } from "@/components/ui/scroll-area";
import { splitPinned } from "@/lib/project-order";
import { matchProjects } from "@/lib/project-search";
import { useSnapshot } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { rowBase } from "../sidebar/nav-row";
import { onSwitcherKey } from "./switcher-keys";
import { SwitcherRow } from "./switcher-row";

/** The search box shows from this many projects on. */
export const SEARCH_FROM = 6;

/**
 * The switcher's list is capped here, below the bar and the dropdown's header. The scroll
 * area's viewport inherits the cap (`max-h-[inherit]`): a `height: 100%` viewport inside a
 * popover that only has a max-height never gets a height to scroll in, and clips instead.
 */
const LIST_MAX = "max-h-[min(calc(78dvh-5.5rem),36rem)]";

/**
 * The top bar switcher's body: an optional search box, then every project as one row, pinned
 * ones first. Rows start collapsed each time the switcher opens; the current project is
 * highlighted and scrolled into view. While searching, the matches come best first in a
 * single list and Enter opens the first.
 */
export function SwitcherList({
  current,
  query,
  onQuery,
  onClose,
  searchRef,
}: {
  current: Project | undefined;
  query: string;
  onQuery: (query: string) => void;
  onClose: () => void;
  searchRef: RefObject<HTMLInputElement | null>;
}) {
  const { data } = useSnapshot();
  const navigate = useNavigate();
  const openAddProject = useUiStore((s) => s.setAddProjectOpen);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const list = useRef<HTMLDivElement>(null);
  const projects = data?.projects ?? [];
  const sessions = data?.sessions ?? [];
  const searchable = projects.length >= SEARCH_FROM;
  const matches = matchProjects(projects, searchable ? query : "");
  const searching = searchable && query.trim() !== "";

  const setOpen = (id: string, open: boolean) => setExpanded((e) => ({ ...e, [id]: open }));
  const openFirst = () => {
    const first = matches[0];
    if (!first) return;
    onClose();
    void navigate({ to: "/projects/$projectId", params: { projectId: first.id } });
  };

  const rows = (group: Project[]) =>
    group.map((project, index) => (
      <SwitcherRow
        key={project.id}
        project={project}
        sessions={sessions.filter((s: Session) => s.projectId === project.id)}
        position={{ index, count: group.length }}
        current={project.id === current?.id}
        expanded={expanded[project.id] ?? false}
        onExpand={(open) => setOpen(project.id, open)}
        onOpen={onClose}
      />
    ));
  const { pinned, others } = splitPinned(matches);

  return (
    <>
      {searchable && (
        <div className="relative px-3 pb-2">
          <Search className="pointer-events-none absolute top-1/2 left-5.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                openFirst();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                list.current?.querySelector<HTMLElement>("[data-nav-row]")?.focus();
              }
            }}
            placeholder="Find a project…"
            aria-label="Find a project"
            data-switcher-search
            className="h-8 w-full rounded-md border border-sidebar-border bg-background/40 pr-2 pl-8 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-input focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          />
        </div>
      )}
      <ScrollArea
        data-testid="switcher-projects"
        className={cn(
          LIST_MAX,
          "[&_[data-slot=scroll-area-viewport]]:max-h-[inherit] [&_[data-slot=scroll-area-viewport]>div]:block!",
        )}
      >
        {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move focus between the rows' own links */}
        <div
          ref={list}
          onKeyDown={(e) =>
            onSwitcherKey(e, {
              expanded: (id) => expanded[id] ?? false,
              setExpanded: setOpen,
              toSearch: () => {
                searchRef.current?.focus();
                return searchRef.current !== null;
              },
            })
          }
          className="flex min-w-0 flex-col gap-px px-3 pb-2"
        >
          {searching ? (
            <section aria-label="Matching projects" className="flex flex-col gap-px">
              {rows(matches)}
              {matches.length === 0 && (
                <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                  No project matches “{query.trim()}”
                </p>
              )}
            </section>
          ) : (
            <>
              {pinned.length > 0 && (
                <section aria-label="Pinned projects" className="flex flex-col gap-px pb-1">
                  <div className="flex h-6 items-center gap-1.5 pl-2">
                    <Pin className="size-3 text-muted-foreground/70" />
                    <SectionLabel>Pinned</SectionLabel>
                  </div>
                  {rows(pinned)}
                </section>
              )}
              <section aria-label="Projects" className="flex flex-col gap-px">
                {pinned.length > 0 && (
                  <div className="flex h-6 items-center pl-2">
                    <SectionLabel>Projects</SectionLabel>
                  </div>
                )}
                {rows(others)}
              </section>
            </>
          )}
          {data && projects.length === 0 && (
            <button
              type="button"
              onClick={() => openAddProject(true)}
              className={cn(rowBase, "text-muted-foreground")}
            >
              <FolderPlus className="size-4" /> Add your first project
            </button>
          )}
        </div>
      </ScrollArea>
    </>
  );
}
