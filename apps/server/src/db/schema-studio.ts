import type { StudioDoc } from "@codefactory/contracts";
import { primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Product Studio: one row per project, its whole record, written in the same transaction as its
 * `studio.doc.updated` event, so it can be rebuilt from the log.
 */
export const studioDocs = sqliteTable("studio_docs", {
  projectId: text("project_id").primaryKey(),
  doc: text("doc", { mode: "json" }).$type<StudioDoc>().notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * What agents answered when they read code for Product Studio, so the same code is never read
 * twice. The key is a fingerprint of the whole request, the code in it included: changed code
 * asks anew. Working data, not a projection: it can be made again from the code.
 */
export const studioAnswers = sqliteTable(
  "studio_answers",
  {
    projectId: text("project_id").notNull(),
    key: text("key").notNull(),
    /** The agent job that asked, such as `studio.codebase`. */
    job: text("job").notNull(),
    answer: text("answer", { mode: "json" }).$type<unknown>().notNull(),
    /** The last day it was used (`YYYY-MM-DD`); long unused ones are dropped. */
    usedOn: text("used_on").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.key] })],
);
