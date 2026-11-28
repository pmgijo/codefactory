import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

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
