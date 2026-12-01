import { type EventOf, JiraTask } from "@codefactory/contracts";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../../db/client";
import { jiraSyncState, jiraTasks } from "../../db/schema";
import type { Tx } from "../../events/projection-db";
import type { EventStore } from "../../events/store";

/**
 * A project's synced Jira tasks (`docs/jira-issue-source.md`): changed only by appending
 * `jira.tasks.synced`, projected into `jira_tasks` in the same transaction, plus when each project
 * was last read (`jira_sync_state`, operational).
 */

/** Project a sync's event inside the append transaction, so the list can be rebuilt. */
export function applyJiraProjection(tx: Tx, e: EventOf<"jira.tasks.synced">): void {
  const { projectId, tasks, removed } = e.payload;
  if (removed.length > 0) {
    tx.delete(jiraTasks)
      .where(and(eq(jiraTasks.projectId, projectId), inArray(jiraTasks.key, removed)))
      .run();
  }
  for (const task of tasks) {
    const row = { projectId, key: task.key, task, updatedAt: task.updatedAt };
    tx.insert(jiraTasks)
      .values(row)
      .onConflictDoUpdate({ target: [jiraTasks.projectId, jiraTasks.key], set: row })
      .run();
  }
}

/** What a read changed against what is stored: new or changed tasks, and keys that left. */
export function diffTasks(
  stored: readonly JiraTask[],
  read: readonly JiraTask[],
): { tasks: JiraTask[]; removed: string[] } {
  const before = new Map(stored.map((t) => [t.key, JSON.stringify(t)]));
  const keys = new Set(read.map((t) => t.key));
  return {
    tasks: read.filter((t) => before.get(t.key) !== JSON.stringify(t)),
    removed: stored.filter((t) => !keys.has(t.key)).map((t) => t.key),
  };
}

/** A project's synced tasks, newest updated first. */
export function jiraTasksOf(db: Db, projectId: string): JiraTask[] {
  return db
    .select()
    .from(jiraTasks)
    .where(eq(jiraTasks.projectId, projectId))
    .orderBy(desc(jiraTasks.updatedAt))
    .all()
    .map((r) => JiraTask.parse(r.task));
}

export class JiraStore {
  constructor(
    private readonly db: Db,
    private readonly store: EventStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The project's tasks, newest updated first. */
  tasks(projectId: string): JiraTask[] {
    return jiraTasksOf(this.db, projectId);
  }

  /** Replace the project's list with what a read found; appends only when something changed. */
  record(projectId: string, read: readonly JiraTask[]): void {
    const { tasks, removed } = diffTasks(this.tasks(projectId), read);
    if (tasks.length > 0 || removed.length > 0) {
      this.store.append([
        { type: "jira.tasks.synced", sessionId: null, payload: { projectId, tasks, removed } },
      ]);
    }
    this.mark(projectId, null);
  }

  /** When the project was last read, and why the last read failed. */
  syncState(projectId: string): { syncedAt: string | null; error: string | null } {
    const row = this.db
      .select()
      .from(jiraSyncState)
      .where(eq(jiraSyncState.projectId, projectId))
      .get();
    return { syncedAt: row?.syncedAt ?? null, error: row?.lastError ?? null };
  }

  /** Note a read: a success (`error` null) moves `syncedAt`, a failure keeps it and says why. */
  mark(projectId: string, error: string | null): void {
    const at = this.now().toISOString();
    const current = this.syncState(projectId);
    const row = {
      projectId,
      syncedAt: error === null ? at : current.syncedAt,
      lastError: error,
      updatedAt: at,
    };
    this.db
      .insert(jiraSyncState)
      .values(row)
      .onConflictDoUpdate({ target: jiraSyncState.projectId, set: row })
      .run();
  }
}
