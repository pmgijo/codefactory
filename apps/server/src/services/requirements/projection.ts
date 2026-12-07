import type { EventOf } from "@codefactory/contracts";
import { requirementBriefs } from "../../db/schema-requirements";
import type { Tx } from "../../events/projection-db";

/** Project a requirements brief's event (§12.9) inside the append transaction. */
export function applyBriefProjection(tx: Tx, e: EventOf<"requirements.brief.updated">): void {
  const brief = e.payload.brief;
  const row = {
    id: brief.id,
    projectId: brief.projectId,
    sessionId: brief.sessionId,
    brief,
    createdAt: brief.createdAt,
    updatedAt: brief.updatedAt,
  };
  tx.insert(requirementBriefs)
    .values(row)
    .onConflictDoUpdate({ target: requirementBriefs.id, set: row })
    .run();
}
