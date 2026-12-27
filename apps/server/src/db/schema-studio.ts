import type { StudioDoc } from "@codefactory/contracts";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Product Studio: one row per project, its whole record, written in the same transaction as its
 * `studio.doc.updated` event, so it can be rebuilt from the log.
 */
export const studioDocs = sqliteTable("studio_docs", {
  projectId: text("project_id").primaryKey(),
  doc: text("doc", { mode: "json" }).$type<StudioDoc>().notNull(),
  updatedAt: text("updated_at").notNull(),
});
