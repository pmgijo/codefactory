import { useNavigate, useRouterState } from "@tanstack/react-router";
import { FolderGit2 } from "lucide-react";
import { useEffect } from "react";
import { useProject } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useProjectTabStore } from "@/stores/project-tab";
import { TAB_ACTIVE_CLASS, TAB_CLASS } from "./session-tab";
import { useCurrentProject } from "./use-current-project";

/** The project a path belongs to, and whether the tab should return to it (not a new draft). */
function projectPage(pathname: string): { id: string; keep: boolean } | null {
  const m = /^\/projects\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!m?.[1]) return null;
  return { id: decodeURIComponent(m[1]), keep: m[2] !== "/new" };
}

/** The project tab apart from the session tabs: a soft accent fill and edge, light and dark. */
const PROJECT_TAB_CLASS =
  "border-primary/40 bg-primary/10 text-foreground hover:bg-primary/20 dark:border-primary/40 dark:bg-primary/15 dark:hover:bg-primary/25";

/**
 * The project as a tab after Home (§13): the project of the page on screen, or the last one you
 * were in. It takes you back to the page you were on there (its Factory, say), so opening a
 * session from a project never loses your place in it.
 */
export function ProjectTab() {
  const navigate = useNavigate();
  const location = useRouterState({ select: (s) => s.location });
  const current = useCurrentProject();
  const last = useProjectTabStore((s) => s.last);
  const places = useProjectTabStore((s) => s.places);
  const place = useProjectTabStore((s) => s.place);
  const lastProject = useProject(last ?? undefined);
  const project = current ?? lastProject;

  const page = projectPage(location.pathname);
  const href = location.href;
  useEffect(() => {
    if (page?.keep) place(page.id, href);
  }, [page?.id, page?.keep, href, place]);

  if (!project) return null;
  const active = page?.id === project.id;
  const target = places[project.id] ?? `/projects/${encodeURIComponent(project.id)}`;
  return (
    <div
      className={cn(TAB_CLASS, PROJECT_TAB_CLASS, "max-w-48 shrink-0", active && TAB_ACTIVE_CLASS)}
      data-testid="project-tab"
    >
      <a
        href={target}
        aria-current={active ? "page" : undefined}
        title={project.name}
        onClick={(e) => {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          void navigate({ href: target });
        }}
        className="flex min-w-0 items-center gap-2 rounded-t-lg py-1 pr-3 pl-3 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:py-2"
      >
        <FolderGit2 className="size-3.5 shrink-0" />
        <span className="truncate">{project.name}</span>
      </a>
    </div>
  );
}
