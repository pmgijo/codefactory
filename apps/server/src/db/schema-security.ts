import type { SecurityReport } from "@codefactory/contracts";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

const json = <T>(name: string) => text(name, { mode: "json" }).$type<T>();

/**
 * The last report CodeFactory read from Snyk, Wiz and SonarQube for a project
 * (`docs/security-issues.md`): the Security tab shows it, across restarts, until a person
 * refreshes it or the project's links change. A cache of the tools, not a projection: losing it
 * only means reading them again. `key` is the project's links when it was read.
 */
export const securityReports = sqliteTable("security_reports", {
  projectId: text("project_id").primaryKey(),
  key: text("key").notNull(),
  report: json<SecurityReport>("report").notNull(),
  fetchedAt: text("fetched_at").notNull(),
});
