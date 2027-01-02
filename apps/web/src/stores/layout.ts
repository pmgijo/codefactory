import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/safe-storage";

export type RightTab =
  | "diff"
  | "context"
  | "files"
  | "browser"
  | "terminal"
  | "github"
  | "details"
  | "thread";

export const RIGHT = { min: 340, max: 900, default: 460 } as const;
/** Chief's panel beside Home, and a project's Assistant beside its pages (one width for both). */
export const CHIEF = { min: 340, max: 800, default: 480 } as const;
/** Chief's share of Home's row beside the page, set by dragging the divider between them. */
export const HOME_CHIEF_SHARE = { min: 0.25, max: 0.75, default: 0.5 } as const;
/** Brainstorm's share of the row beside a requirements brief. */
export const BRAINSTORM_SHARE = { min: 0.3, max: 0.7, default: 0.5 } as const;
/** Product Studio's right side panel (a source's form, a capability). */
export const STUDIO_PANEL = { min: 320, max: 900, default: 400 } as const;
export const DRAWER = { min: 140, max: 600, default: 260 } as const;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

interface LayoutState {
  rightOpen: boolean;
  /**
   * The right panel as an overlay sheet (phones and tablets). Not persisted, so a phone
   * never opens on a sheet covering the transcript.
   */
  rightSheetOpen: boolean;
  rightWidth: number;
  rightTab: RightTab;
  /**
   * Subagent thread shown in the right panel's Thread tab; `focusItemId` (a search hit) opens
   * it at that item instead of the end.
   */
  childThread: { sessionId: string; threadId: string; focusItemId?: string } | null;
  drawerOpen: boolean;
  drawerHeight: number;
  /** The project's Assistant docked beside a project page (§13). Shared by every project. */
  assistantOpen: boolean;
  /** Chief docked beside Home (§13). Open the first time, so a new install has someone to ask. */
  chiefOpen: boolean;
  /** Width of Chief's panel, set by dragging its divider. */
  chiefWidth: number;
  /** Chief's share of Home's row (`HOME_CHIEF_SHARE`), set by dragging the divider. */
  homeChiefShare: number;
  /** Brainstorm's share of the requirements review area. */
  brainstormShare: number;
  /** Width of Product Studio's right side panel, set by dragging its splitter. */
  studioPanelWidth: number;
  /** Projects expanded in the sidebar's tree (the top bar's switcher keeps its own). */
  expandedProjects: Record<string, boolean>;
  /**
   * The project tree pinned as a left side panel on wider screens, beside the top bar's
   * switcher. Phones and portrait tablets keep their drawer either way.
   */
  projectsPinned: boolean;
  setRightWidth: (w: number) => void;
  toggleRight: (open?: boolean) => void;
  openRightTab: (tab: RightTab) => void;
  openChildThread: (sessionId: string, threadId: string, focusItemId?: string) => void;
  setDrawerHeight: (h: number) => void;
  toggleDrawer: (open?: boolean) => void;
  toggleAssistant: (open?: boolean) => void;
  toggleChief: (open?: boolean) => void;
  setChiefWidth: (w: number) => void;
  setHomeChiefShare: (share: number) => void;
  setBrainstormShare: (share: number) => void;
  setStudioPanelWidth: (w: number) => void;
  toggleProject: (id: string, open?: boolean) => void;
  setProjectsPinned: (pinned: boolean) => void;
}

/** Shell layout: panel sizes, open state and tabs. Persisted per browser. */
export const useLayoutStore = create<LayoutState>()(
  persist(
    (set) => ({
      rightOpen: true,
      rightSheetOpen: false,
      rightWidth: RIGHT.default,
      rightTab: "diff",
      childThread: null,
      drawerOpen: false,
      drawerHeight: DRAWER.default,
      assistantOpen: false,
      chiefOpen: true,
      chiefWidth: CHIEF.default,
      homeChiefShare: HOME_CHIEF_SHARE.default,
      brainstormShare: BRAINSTORM_SHARE.default,
      studioPanelWidth: STUDIO_PANEL.default,
      expandedProjects: { "p-storefront": true, "p-billing": true },
      projectsPinned: false,
      setRightWidth: (w) => set({ rightWidth: clamp(w, RIGHT.min, RIGHT.max) }),
      toggleRight: (open) =>
        set((s) => {
          const next = open ?? !s.rightOpen;
          return { rightOpen: next, rightSheetOpen: next };
        }),
      openRightTab: (tab) => set({ rightTab: tab, rightOpen: true, rightSheetOpen: true }),
      openChildThread: (sessionId, threadId, focusItemId) =>
        set({
          childThread: { sessionId, threadId, ...(focusItemId ? { focusItemId } : {}) },
          rightTab: "thread",
          rightOpen: true,
          rightSheetOpen: true,
        }),
      setDrawerHeight: (h) => set({ drawerHeight: clamp(h, DRAWER.min, DRAWER.max) }),
      toggleDrawer: (open) => set((s) => ({ drawerOpen: open ?? !s.drawerOpen })),
      toggleAssistant: (open) => set((s) => ({ assistantOpen: open ?? !s.assistantOpen })),
      toggleChief: (open) => set((s) => ({ chiefOpen: open ?? !s.chiefOpen })),
      setChiefWidth: (w) => set({ chiefWidth: clamp(w, CHIEF.min, CHIEF.max) }),
      setHomeChiefShare: (share) =>
        set({ homeChiefShare: clamp(share, HOME_CHIEF_SHARE.min, HOME_CHIEF_SHARE.max) }),
      setBrainstormShare: (share) =>
        set({ brainstormShare: clamp(share, BRAINSTORM_SHARE.min, BRAINSTORM_SHARE.max) }),
      setStudioPanelWidth: (w) =>
        set({ studioPanelWidth: clamp(w, STUDIO_PANEL.min, STUDIO_PANEL.max) }),
      toggleProject: (id, open) =>
        set((s) => ({
          expandedProjects: { ...s.expandedProjects, [id]: open ?? !s.expandedProjects[id] },
        })),
      setProjectsPinned: (projectsPinned) => set({ projectsPinned }),
    }),
    {
      name: "codefactory.layout",
      storage: createJSONStorage(() => safeLocalStorage),
      partialize: ({ childThread: _c, rightSheetOpen: _s, ...rest }) => rest,
    },
  ),
);
