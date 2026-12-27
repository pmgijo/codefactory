import { type EventOf, StudioDoc } from "@codefactory/contracts";
import { eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { studioDocs } from "../../db/schema-studio";
import type { Tx } from "../../events/projection-db";
import type { EventStore } from "../../events/store";

/** Project a Product Studio record's event inside the append transaction. */
export function applyStudioProjection(tx: Tx, e: EventOf<"studio.doc.updated">): void {
  const doc = e.payload.doc;
  const row = { projectId: doc.projectId, doc, updatedAt: doc.updatedAt };
  tx.insert(studioDocs)
    .values(row)
    .onConflictDoUpdate({ target: studioDocs.projectId, set: row })
    .run();
}

/**
 * Product Studio records over the event log: reads come from the `studio_docs` projection,
 * writes append `studio.doc.updated` (projected in the same transaction).
 */
export class StudioStore {
  constructor(
    private readonly db: Db,
    private readonly events: EventStore,
  ) {}

  find(projectId: string): StudioDoc | undefined {
    const row = this.db.select().from(studioDocs).where(eq(studioDocs.projectId, projectId)).get();
    return row ? StudioDoc.parse(row.doc) : undefined;
  }

  save(doc: StudioDoc): StudioDoc {
    const parsed = StudioDoc.parse(doc);
    this.events.append([{ type: "studio.doc.updated", sessionId: null, payload: { doc: parsed } }]);
    return parsed;
  }
}
