import type { Project } from "@codefactory/contracts";
import { defaultFilter } from "cmdk";

/**
 * Projects whose name matches `query`, best match first, with the command palette's fuzzy
 * matching. Ties keep the list's own order (pinned first, then the user's order). An empty
 * query returns the list as it is.
 */
export function matchProjects(projects: readonly Project[], query: string): Project[] {
  const search = query.trim();
  if (!search) return [...projects];
  return projects
    .map((project, index) => ({ project, index, score: defaultFilter(project.name, search) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((m) => m.project);
}
