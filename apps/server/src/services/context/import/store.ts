import {
  type ContextImport,
  ContextImportActiveState,
  type ContextImportState,
} from "@codefactory/contracts";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../../../db/client";
import { contextImports } from "../../../db/schema-context";
import type { EventStore } from "../../../events/store";

/** Fields imports saved by an earlier version lack (the projection keeps the JSON as written). */
function withDefaults(imp: ContextImport): ContextImport {
  return {
    ...imp,
    resumeTo: imp.resumeTo ?? null,
    topics: imp.topics.map((t) => ({
      ...t,
      decision: t.decision ?? null,
      failedStage: t.failedStage ?? null,
    })),
  };
}

/**
 * Site imports (§12.7) over the event log: reads come from the `context_imports` projection,
 * writes append `context.import.updated` (projected in the same transaction). Nothing about an
 * import is kept in memory, so a restart carries on from what is stored.
 */
export class ContextImportStore {
  constructor(
    private readonly db: Db,
    private readonly events: EventStore,
  ) {}

  find(id: string): ContextImport | undefined {
    const row = this.db.select().from(contextImports).where(eq(contextImports.id, id)).get();
    return row ? withDefaults(row.import) : undefined;
  }

  /** A project's imports, newest first. */
  list(projectId: string, limit = 50): ContextImport[] {
    return this.db
      .select()
      .from(contextImports)
      .where(eq(contextImports.projectId, projectId))
      .orderBy(desc(contextImports.createdAt))
      .limit(limit)
      .all()
      .map((r) => withDefaults(r.import));
  }

  /** Every import the loop still works on, in any project. */
  active(): ContextImport[] {
    return this.inStates(ContextImportActiveState.options);
  }

  /** The project's import of `host` that hasn't finished (stopped and failed ones included). */
  unfinished(projectId: string, host: string): ContextImport | undefined {
    const states: ContextImportState[] = [...ContextImportActiveState.options, "stopped", "failed"];
    return this.db
      .select()
      .from(contextImports)
      .where(
        and(
          eq(contextImports.projectId, projectId),
          eq(contextImports.host, host),
          inArray(contextImports.state, states),
        ),
      )
      .orderBy(desc(contextImports.createdAt))
      .get()?.import;
  }

  private inStates(states: readonly ContextImportState[]): ContextImport[] {
    return this.db
      .select()
      .from(contextImports)
      .where(inArray(contextImports.state, [...states]))
      .all()
      .map((r) => withDefaults(r.import));
  }

  /** Save the import as it is now. The caller stamps `updatedAt` (the steps do). */
  save(imp: ContextImport): ContextImport {
    this.events.append([
      { type: "context.import.updated", sessionId: null, payload: { import: imp } },
    ]);
    return imp;
  }
}
