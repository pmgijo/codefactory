import type { Session } from "@codefactory/contracts";
import { statusTone } from "@/lib/format";

/** Sessions the strip remembers from your visits. Sessions that wait on you show on top of this. */
export const MAX_OPEN_SESSIONS = 8;

/** One tab of the session strip. `waiting` tabs have no close button: they stay until answered. */
export interface StripTab {
  session: Session;
  waiting: boolean;
  /** What it waits on you for, said on the tab, when it does. */
  need: TabNeed | null;
  /** News since you last looked at it: its turn ended (`done`) or it failed. */
  news: TabNews | null;
}

/** What happened in a tab you weren't looking at: the agent finished its turn, or failed. */
export type TabNews = "done" | "failed";

/** When you last saw each session (its `updatedAt` then), by id. */
export type SeenAt = Readonly<Record<string, string>>;

/**
 * News on a tab: the agent finished its turn (or failed) after you last looked at it. Shown
 * until you open the tab; never for a session that needs you (that says so instead).
 */
export function tabNews(s: Session, seenAt: string | undefined): TabNews | null {
  if (!isAgent(s) || tabNeed(s) || !seenAt) return null;
  if (Date.parse(s.updatedAt) <= Date.parse(seenAt)) return null;
  if (s.status === "failed") return "failed";
  return s.status === "idle" || s.status === "completed" ? "done" : null;
}

/** Why a session needs you: a spec to approve, or a question or approval the agent is blocked on. */
export type TabNeed = "spec" | "answer";

const isAgent = (s: Session) => s.role === "agent" && !s.archivedAt;

/** What the session waits on you for, if anything. */
export function tabNeed(s: Session): TabNeed | null {
  if (!isAgent(s)) return null;
  // The agent ended its turn to hand its spec in: it waits for your approval though it is idle.
  if (s.spec?.state === "proposed") return "spec";
  return statusTone[s.status] === "waiting" ? "answer" : null;
}

const isWaiting = (s: Session) => tabNeed(s) !== null;
const byAge = (a: Session, b: Session) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt);

/** Whether a session belongs in the strip at all: agent sessions that are not archived. */
export const isStripSession = isAgent;

/** The visited sessions with `id` added at the end; the oldest drop out past `max`. */
export function rememberSession(
  open: readonly string[],
  id: string,
  max = MAX_OPEN_SESSIONS,
): string[] {
  if (open.includes(id)) return [...open];
  const next = [...open, id];
  return next.length > max ? next.slice(next.length - max) : next;
}

/**
 * The strip's tabs: the sessions you visited, in the order you opened them (the ones that no
 * longer exist or were archived drop out), then every other session that waits on you, the one
 * waiting longest first. Needs-you work is never hidden by the cap.
 */
export function stripTabs(
  sessions: readonly Session[],
  open: readonly string[],
  seen: SeenAt = {},
): StripTab[] {
  const byId = new Map(sessions.filter(isAgent).map((s) => [s.id, s]));
  const tabs: StripTab[] = [];
  const shown = new Set<string>();
  for (const id of open) {
    const session = byId.get(id);
    if (!session || shown.has(id)) continue;
    shown.add(id);
    tabs.push({
      session,
      waiting: isWaiting(session),
      need: tabNeed(session),
      news: tabNews(session, seen[id]),
    });
  }
  const others = sessions.filter((s) => isWaiting(s) && !shown.has(s.id)).sort(byAge);
  for (const session of others) {
    tabs.push({ session, waiting: true, need: tabNeed(session), news: null });
  }
  return tabs;
}

/** How many sessions wait on you. */
export function waitingCount(sessions: readonly Session[]): number {
  return sessions.filter(isWaiting).length;
}

/**
 * The session to jump to for "next that needs you": the one after `currentId` among those that
 * wait, longest waiting first, wrapping round. From a page that isn't one of them, the first.
 */
export function nextWaiting(
  sessions: readonly Session[],
  currentId: string | undefined,
): Session | undefined {
  const waiting = sessions.filter(isWaiting).sort(byAge);
  if (waiting.length === 0) return undefined;
  const at = waiting.findIndex((s) => s.id === currentId);
  return waiting[(at + 1) % waiting.length];
}

/** Where to go after closing the tab `closedId`: its right neighbour, else its left, else nothing. */
export function tabAfterClose(tabs: readonly StripTab[], closedId: string): string | null {
  const at = tabs.findIndex((t) => t.session.id === closedId);
  const rest = tabs.filter((t) => t.session.id !== closedId);
  return rest[Math.min(Math.max(at, 0), rest.length - 1)]?.session.id ?? null;
}

/** How many sessions split view shows side by side; the other tabs stay tabs. */
export const MAX_SPLIT_PANELS = 3;

/**
 * The sessions split view shows (§13): the one on screen and the newest other tabs, up to `max`,
 * in strip order. None when the session on screen isn't a tab or there is nothing beside it.
 */
export function splitPanels(
  tabIds: readonly string[],
  currentId: string,
  max = MAX_SPLIT_PANELS,
): string[] {
  if (!tabIds.includes(currentId) || tabIds.length < 2) return [];
  const others = tabIds.filter((id) => id !== currentId).slice(-(max - 1));
  return tabIds.filter((id) => id === currentId || others.includes(id));
}
