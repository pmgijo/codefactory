import type { Session } from "@codefactory/contracts";
import { useSyncExternalStore } from "react";

/**
 * Approved specs hidden from above the composer in this browser: `["<sessionId>:<version>", ...]`,
 * the most recently hidden last. Keyed by version, so a revised spec the agent hands in later shows
 * again. Only the card goes: the spec still holds, and the session's menu shows it again.
 */
const KEY = "codefactory.spec-hidden";
/** Entries remembered; the oldest go first. */
const MAX = 300;

/** What this page hid, for when localStorage can't be written (private mode, quota). */
let memory: string[] = [];
let storageWorks = true;
let version = 0;
const listeners = new Set<() => void>();

type SpecOf = Pick<Session, "id" | "spec">;

const entryOf = (session: SpecOf) =>
  session.spec ? `${session.id}:${session.spec.version}` : null;

function parse(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((e): e is string => typeof e === "string") : [];
  } catch {
    return [];
  }
}

function load(): string[] {
  if (!storageWorks) return memory;
  try {
    return parse(localStorage.getItem(KEY));
  } catch {
    return memory;
  }
}

function save(next: string[]): void {
  memory = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    storageWorks = true;
  } catch {
    // private mode or full: remembered for this page only
    storageWorks = false;
  }
  version++;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Hidden or shown in another tab: the same here.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY && e.key !== null) return;
    version++;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

const getVersion = () => version;

/** True when the session's approved spec was hidden in this browser (only an approved one hides). */
export function specHidden(session: SpecOf): boolean {
  const entry = entryOf(session);
  return session.spec?.state === "approved" && entry !== null && load().includes(entry);
}

/** `specHidden`, re-rendering when a spec is hidden or shown anywhere on the page or in another tab. */
export function useSpecHidden(session: SpecOf): boolean {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  return specHidden(session);
}

/** Hide the session's approved spec from above the composer, or show it again. */
export function setSpecHidden(session: SpecOf, hidden: boolean): void {
  const entry = entryOf(session);
  if (!entry) return;
  const rest = load().filter((e) => e !== entry);
  save(hidden ? [...rest, entry].slice(-MAX) : rest);
}
