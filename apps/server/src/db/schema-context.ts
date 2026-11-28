import type { ContextImport } from "@codefactory/contracts";
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Site imports of the context library (§12.7): one row per import, written in the same
 * transaction as its `context.import.updated` event, so an import can be rebuilt from the log
 * and carried on after a restart. Page text is not here: it is files in the data folder.
 */
export const contextImports = sqliteTable(
  "context_imports",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    /** The site's host: one unfinished import per project and host. */
    host: text("host").notNull(),
    state: text("state").notNull(),
    import: text("import", { mode: "json" }).$type<ContextImport>().notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("context_imports_project").on(t.projectId, t.createdAt),
    index("context_imports_state").on(t.state),
  ],
);

/**
 * How often each context document reached agents (§12.7). Operational counters like
 * `provider_backoffs`, written directly rather than through events: the documents themselves are
 * files in the project, and nothing is rebuilt from these.
 */
export const contextDocStats = sqliteTable(
  "context_doc_stats",
  {
    projectId: text("project_id").notNull(),
    /** The document's slug (`ContextSlug`). */
    slug: text("slug").notNull(),
    /** Briefs that carried its summary. */
    timesInjected: integer("times_injected").notNull().default(0),
    /** Times an agent read it in full. */
    timesPulled: integer("times_pulled").notNull().default(0),
    lastInjectedAt: text("last_injected_at"),
    lastPulledAt: text("last_pulled_at"),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.slug] })],
);
