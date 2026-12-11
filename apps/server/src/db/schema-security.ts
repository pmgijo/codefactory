import type { SecurityFindingRef, SecurityReport } from "@codefactory/contracts";
import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";

const json = <T>(name: string) => text(name, { mode: "json" }).$type<T>();

/**
 * The last report CodeFactory read from Snyk, Wiz and SonarQube for a project
 * (`docs/security-issues.md`): the Security tab and the Automated Workflow work from it, and the
 * tools are read again only on request (Refresh) or when the Automated Workflow finds it old. A
 * cache of the tools, not a projection: losing it only means reading them again. `key` is the
 * project's links when it was read; a report read under other links is read again.
 */
export const securityReports = sqliteTable("security_reports", {
  projectId: text("project_id").primaryKey(),
  key: text("key").notNull(),
  report: json<SecurityReport>("report").notNull(),
  fetchedAt: text("fetched_at").notNull(),
});

/**
 * The findings each session started from the Security tab's Fix button took, so the tab can show
 * them as being worked on. Automation runs keep theirs on the run, the factory on its items.
 */
export const securityFixes = sqliteTable(
  "security_fixes",
  {
    sessionId: text("session_id").primaryKey(),
    projectId: text("project_id").notNull(),
    findings: json<SecurityFindingRef[]>("findings").notNull(),
    startedAt: text("started_at").notNull(),
  },
  (t) => [index("security_fixes_project").on(t.projectId, t.startedAt)],
);
