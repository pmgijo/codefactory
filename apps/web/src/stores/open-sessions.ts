import { create } from "zustand";
import { persist } from "zustand/middleware";
import { rememberSession } from "@/lib/session-tabs";

interface OpenSessionsState {
  /** Ids of the sessions you visited, oldest first. The session strip shows them as tabs. */
  ids: string[];
  /** Add a session you just opened to the strip. */
  remember: (id: string) => void;
  /** Take a session's tab off the strip. */
  close: (id: string) => void;
  /** When you last saw each session: its `updatedAt` while it was on screen. */
  seen: Record<string, string>;
  /** You are looking at the session as it was at `updatedAt`. */
  markSeen: (id: string, updatedAt: string) => void;
  /** Split view: the open session tabs side by side, as panels, instead of one at a time. */
  split: boolean;
  toggleSplit: () => void;
}

/** The tabs of the session strip (§13). Persisted per browser. */
export const useOpenSessionsStore = create<OpenSessionsState>()(
  persist(
    (set) => ({
      ids: [],
      remember: (id) =>
        set((s) => {
          if (s.ids.includes(id)) return s;
          const ids = rememberSession(s.ids, id);
          // A session that dropped off the strip forgets when you saw it.
          const seen = Object.fromEntries(Object.entries(s.seen).filter(([k]) => ids.includes(k)));
          return { ids, seen };
        }),
      close: (id) =>
        set((s) => {
          const { [id]: _gone, ...seen } = s.seen;
          return { ids: s.ids.filter((x) => x !== id), seen };
        }),
      seen: {},
      markSeen: (id, updatedAt) =>
        set((s) => (s.seen[id] === updatedAt ? s : { seen: { ...s.seen, [id]: updatedAt } })),
      split: false,
      toggleSplit: () => set((s) => ({ split: !s.split })),
    }),
    { name: "codefactory.open-sessions" },
  ),
);
