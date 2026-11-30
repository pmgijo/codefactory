import { type EventOf, PrGateRecord, prGateRecordId } from "@codefactory/contracts";
import { and, eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { prGates } from "../../db/schema";
import type { Tx } from "../../events/projection-db";
import type { EventStore } from "../../events/store";

/**
 * The gates of a session's pull request (§9), stored: one record per pull request, changed only
 * by appending `pr_gates.updated` with the whole record, which is projected into `pr_gates` in
 * the same transaction.
 */

/** Project a record's event inside the append transaction, so it can be rebuilt. */
export function applyPrGatesProjection(tx: Tx, e: EventOf<"pr_gates.updated">): void {
  const { record } = e.payload;
  const row = {
    projectId: record.projectId,
    number: record.number,
    record,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
  tx.insert(prGates)
    .values(row)
    .onConflictDoUpdate({ target: [prGates.projectId, prGates.number], set: row })
    .run();
}

export class PrGateStore {
  constructor(
    private readonly db: Db,
    private readonly store: EventStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The pull request's record; undefined before anything was recorded for it. */
  find(projectId: string, number: number): PrGateRecord | undefined {
    const row = this.db
      .select()
      .from(prGates)
      .where(and(eq(prGates.projectId, projectId), eq(prGates.number, number)))
      .get();
    // Parsed, so a record from before a field existed reads with that field's default.
    return row ? PrGateRecord.parse(row.record) : undefined;
  }

  /**
   * Change the pull request's record, creating an empty one first when it has none. A change
   * that returns the record it was given appends nothing.
   */
  update(
    projectId: string,
    number: number,
    change: (record: PrGateRecord) => PrGateRecord,
  ): PrGateRecord {
    const at = this.now().toISOString();
    const current =
      this.find(projectId, number) ??
      PrGateRecord.parse({
        id: prGateRecordId(projectId, number),
        projectId,
        number,
        createdAt: at,
        updatedAt: at,
      });
    const changed = change(current);
    if (changed === current) return current;
    const record = { ...changed, updatedAt: at };
    this.store.append([{ type: "pr_gates.updated", sessionId: null, payload: { record } }]);
    return record;
  }
}
