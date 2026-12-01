import type { JiraTask } from "@codefactory/contracts";
import { primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Jira projections (`docs/jira-issue-source.md`). `jira_tasks` is written in the same transaction
 * as `jira.tasks.synced`, so it can be rebuilt from the log. `jira_sync_state` is operational
 * (when a project was last read, and why the read failed), like `github_sync_state`, and is not
 * event-sourced.
 */

const json = <T>(name: string) => text(name, { mode: "json" }).$type<T>();

/** A project's synced Jira tasks, one row per task. */
export const jiraTasks = sqliteTable(
  "jira_tasks",
  {
    projectId: text("project_id").notNull(),
    key: text("key").notNull(),
    task: json<JiraTask>("task").notNull(),
    /** When Jira last changed the task, for ordering; null when not read. */
    updatedAt: text("updated_at"),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.key] })],
);

/** When each project's tasks were last read, and why the last read failed. */
export const jiraSyncState = sqliteTable("jira_sync_state", {
  projectId: text("project_id").primaryKey(),
  syncedAt: text("synced_at"),
  lastError: text("last_error"),
  updatedAt: text("updated_at").notNull(),
});
