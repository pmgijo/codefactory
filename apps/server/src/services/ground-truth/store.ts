import { type EventOf, emptyGroundTruth, type GroundTruth } from "@codefactory/contracts";
import { eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { groundTruth } from "../../db/schema-context";
import type { Tx } from "../../events/projection-db";
import type { EventStore } from "../../events/store";

/** Project a ground truth event (§12.8) inside the append transaction, so it can be rebuilt. */
export function applyGroundTruthProjection(tx: Tx, e: EventOf<"ground_truth.updated">): void {
  const record = e.payload.groundTruth;
  const row = { projectId: record.projectId, record, updatedAt: record.updatedAt };
  tx.insert(groundTruth)
    .values(row)
    .onConflictDoUpdate({ target: groundTruth.projectId, set: row })
    .run();
}

/**
 * Each project's ground truth over the event log: reads come from the `ground_truth`
 * projection, writes append `ground_truth.updated`. Nothing is kept in memory.
 */
export class GroundTruthStore {
  constructor(
    private readonly db: Db,
    private readonly events: EventStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  find(projectId: string): GroundTruth | undefined {
    return this.db.select().from(groundTruth).where(eq(groundTruth.projectId, projectId)).get()
      ?.record;
  }

  /** The record, or an empty one that isn't saved yet. */
  get(projectId: string): GroundTruth {
    return this.find(projectId) ?? emptyGroundTruth(projectId, this.now().toISOString());
  }

  /** Every project that has a record. */
  all(): GroundTruth[] {
    return this.db
      .select()
      .from(groundTruth)
      .all()
      .map((r) => r.record);
  }

  /** Change a project's record and save it, stamping `updatedAt`. */
  update(projectId: string, change: (current: GroundTruth) => GroundTruth): GroundTruth {
    const next = { ...change(this.get(projectId)), updatedAt: this.now().toISOString() };
    this.events.append([
      { type: "ground_truth.updated", sessionId: null, payload: { groundTruth: next } },
    ]);
    return next;
  }
}
