import { RequirementsBrief } from "@codefactory/contracts";
import { desc, eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { requirementBriefs } from "../../db/schema-requirements";
import type { EventStore } from "../../events/store";

/** Parse a stored brief, filling fields an earlier version didn't write. */
function read(row: { brief: unknown }): RequirementsBrief {
  return RequirementsBrief.parse(row.brief);
}

/**
 * Requirements briefs (§12.9) over the event log: reads come from the `requirement_briefs`
 * projection, writes append `requirements.brief.updated` (projected in the same transaction).
 */
export class BriefStore {
  constructor(
    private readonly db: Db,
    private readonly events: EventStore,
  ) {}

  find(id: string): RequirementsBrief | undefined {
    const row = this.db.select().from(requirementBriefs).where(eq(requirementBriefs.id, id)).get();
    return row ? read(row) : undefined;
  }

  /** The brief whose analyst `sessionId` is. */
  bySession(sessionId: string): RequirementsBrief | undefined {
    const row = this.db
      .select()
      .from(requirementBriefs)
      .where(eq(requirementBriefs.sessionId, sessionId))
      .get();
    return row ? read(row) : undefined;
  }

  /** A project's briefs, newest first. */
  list(projectId: string): RequirementsBrief[] {
    return this.db
      .select()
      .from(requirementBriefs)
      .where(eq(requirementBriefs.projectId, projectId))
      .orderBy(desc(requirementBriefs.createdAt))
      .all()
      .map(read);
  }

  save(brief: RequirementsBrief): RequirementsBrief {
    const parsed = RequirementsBrief.parse(brief);
    this.events.append([
      { type: "requirements.brief.updated", sessionId: null, payload: { brief: parsed } },
    ]);
    return parsed;
  }
}
