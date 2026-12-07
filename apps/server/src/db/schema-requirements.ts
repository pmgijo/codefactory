import type { RequirementsBrief } from "@codefactory/contracts";
import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Requirements briefs (§12.9): one row per brief, written in the same transaction as its
 * `requirements.brief.updated` event, so it can be rebuilt from the log. Source text is not here:
 * it is files in the data folder (`requirements/<briefId>/`).
 */
export const requirementBriefs = sqliteTable(
  "requirement_briefs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    /** The analyst session, for finding the brief a session works on. */
    sessionId: text("session_id"),
    brief: text("brief", { mode: "json" }).$type<RequirementsBrief>().notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("requirement_briefs_project").on(t.projectId, t.createdAt),
    index("requirement_briefs_session").on(t.sessionId),
  ],
);
