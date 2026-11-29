import type { Session } from "@codefactory/contracts";
import { statusTone } from "@/lib/format";

/** Projects up to this many show their workers and Assistant on Home; more stay as plain cards. */
export const TREE_MAX_PROJECTS = 2;

/** Workers listed under a project before "N more". */
export const TREE_MAX_WORKERS = 3;

const rank = { waiting: 0, running: 1, failed: 2, idle: 3, done: 4 } as const;

/**
 * A project's workers (its agent sessions that are not archived): the ones that need you first,
 * then the running ones, then failed, then the rest, newest first within each.
 */
export function projectWorkers(sessions: readonly Session[], projectId: string): Session[] {
  return sessions
    .filter((s) => s.projectId === projectId && s.role === "agent" && !s.archivedAt)
    .sort(
      (a, b) =>
        rank[statusTone[a.status]] - rank[statusTone[b.status]] ||
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    );
}

/** What a project is doing: `waiting` beats `running` beats `idle`. Counts workers only. */
export function projectActivity(workers: readonly Session[]): {
  state: "waiting" | "running" | "idle";
  running: number;
  waiting: number;
} {
  const running = workers.filter((s) => statusTone[s.status] === "running").length;
  const waiting = workers.filter((s) => statusTone[s.status] === "waiting").length;
  return { state: waiting > 0 ? "waiting" : running > 0 ? "running" : "idle", running, waiting };
}
