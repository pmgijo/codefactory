import type { ContextDocStats } from "@codefactory/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { contextDocStats } from "../../db/schema";

/**
 * How often each context document reached agents (§12.7), in `context_doc_stats`. The library
 * shows the counts, and the selector prefers the document agents read in full more often.
 */
export class ContextStatsStore {
  constructor(private readonly db: Db) {}

  /** The project's counters by slug. */
  all(projectId: string): Map<string, ContextDocStats> {
    const rows = this.db
      .select()
      .from(contextDocStats)
      .where(eq(contextDocStats.projectId, projectId))
      .all();
    return new Map(rows.map(({ projectId: _p, slug, ...stats }) => [slug, stats]));
  }

  /** A brief carried these documents' summaries. */
  injected(projectId: string, slugs: readonly string[], at: string): void {
    for (const slug of slugs) {
      this.db
        .insert(contextDocStats)
        .values({ projectId, slug, timesInjected: 1, lastInjectedAt: at })
        .onConflictDoUpdate({
          target: [contextDocStats.projectId, contextDocStats.slug],
          set: {
            timesInjected: sql`${contextDocStats.timesInjected} + 1`,
            lastInjectedAt: at,
          },
        })
        .run();
    }
  }

  /** An agent read the document in full. */
  pulled(projectId: string, slug: string, at: string): void {
    this.db
      .insert(contextDocStats)
      .values({ projectId, slug, timesPulled: 1, lastPulledAt: at })
      .onConflictDoUpdate({
        target: [contextDocStats.projectId, contextDocStats.slug],
        set: { timesPulled: sql`${contextDocStats.timesPulled} + 1`, lastPulledAt: at },
      })
      .run();
  }

  /** The document is gone: its counters go with it. */
  remove(projectId: string, slug: string): void {
    this.db
      .delete(contextDocStats)
      .where(and(eq(contextDocStats.projectId, projectId), eq(contextDocStats.slug, slug)))
      .run();
  }
}
