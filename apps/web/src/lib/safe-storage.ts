import type { StateStorage } from "zustand/middleware";

/**
 * `localStorage` for persisted stores, where reading or writing can fail (private windows,
 * blocked site data, a full quota): a failed read is "nothing saved", a failed write is
 * dropped, and the app keeps working with the state in memory.
 */
export const safeLocalStorage: StateStorage = {
  getItem: (name) => {
    try {
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      window.localStorage.setItem(name, value);
    } catch {
      // Not saved: the setting lasts until the page reloads.
    }
  },
  removeItem: (name) => {
    try {
      window.localStorage.removeItem(name);
    } catch {
      // Nothing to do.
    }
  },
};
