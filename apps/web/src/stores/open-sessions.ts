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
}

/** The tabs of the session strip (§13). Persisted per browser. */
export const useOpenSessionsStore = create<OpenSessionsState>()(
  persist(
    (set) => ({
      ids: [],
      remember: (id) => set((s) => (s.ids.includes(id) ? s : { ids: rememberSession(s.ids, id) })),
      close: (id) => set((s) => ({ ids: s.ids.filter((x) => x !== id) })),
    }),
    { name: "codefactory.open-sessions" },
  ),
);
