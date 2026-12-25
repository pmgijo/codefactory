import { create } from "zustand";
import { persist } from "zustand/middleware";

interface ProjectTabState {
  /** The project you were in last, shown as the strip's project tab when the page has none. */
  last: string | null;
  /** The page you were on in each project (its path and search), so its tab takes you back. */
  places: Record<string, string>;
  /** You are on `href`, a page of project `projectId`. */
  place: (projectId: string, href: string) => void;
}

/** The strip's project tab (§13): the last project you were in and where you were in it. */
export const useProjectTabStore = create<ProjectTabState>()(
  persist(
    (set) => ({
      last: null,
      places: {},
      place: (projectId, href) =>
        set((s) =>
          s.last === projectId && s.places[projectId] === href
            ? s
            : { last: projectId, places: { ...s.places, [projectId]: href } },
        ),
    }),
    { name: "codefactory.project-tab" },
  ),
);
