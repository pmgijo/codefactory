import type { EventOf } from "@codefactory/contracts";
import { contextImports } from "../../../db/schema-context";
import type { Tx } from "../../../events/projection-db";

/** Project a site import's event (§12.7) inside the append transaction, so it can be rebuilt. */
export function applyContextImportProjection(tx: Tx, e: EventOf<"context.import.updated">): void {
  const imp = e.payload.import;
  const row = {
    id: imp.id,
    projectId: imp.projectId,
    host: imp.host,
    state: imp.state,
    import: imp,
    createdAt: imp.createdAt,
    updatedAt: imp.updatedAt,
  };
  tx.insert(contextImports)
    .values(row)
    .onConflictDoUpdate({ target: contextImports.id, set: row })
    .run();
}
