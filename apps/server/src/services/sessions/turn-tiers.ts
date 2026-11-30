import { TurnTier } from "@codefactory/contracts";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { items, turns } from "../../db/schema";

/**
 * The tier each turn CodeFactory started for a step recorded (§15.4): `UserInput.tier` on the
 * message that started the turn, which the transcript already stores. Read for the scorecard,
 * never inferred from a model's name.
 */

/** Session ids per query, so no query has too many parameters. */
const ID_CHUNK = 500;

/** One turn's recorded tier, with when the turn started (for "the last implementation turn"). */
export interface RecordedTurnTier {
  sessionId: string;
  turnId: string;
  /** When the turn started; the message's own time when the turn row is gone. */
  startedAt: string;
  tier: TurnTier;
}

/**
 * The recorded tiers of these sessions' turns: for each turn, the first message in it that
 * carries one. A record that no longer parses is left out, as if none were recorded.
 */
export function readTurnTiers(db: Db, sessionIds: Iterable<string>): RecordedTurnTier[] {
  const ids = [...new Set(sessionIds)];
  const out: RecordedTurnTier[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const rows = db
      .select({
        sessionId: items.sessionId,
        turnId: items.turnId,
        data: items.data,
        createdAt: items.createdAt,
        startedAt: turns.startedAt,
      })
      .from(items)
      .leftJoin(turns, and(eq(turns.sessionId, items.sessionId), eq(turns.id, items.turnId)))
      .where(
        and(
          inArray(items.sessionId, ids.slice(i, i + ID_CHUNK)),
          eq(items.kind, "user_message"),
          isNotNull(sql`json_extract(${items.data}, '$.input.tier')`),
        ),
      )
      .orderBy(asc(items.sessionId), asc(items.position))
      .all();
    for (const r of rows) {
      const key = `${r.sessionId}\u0000${r.turnId}`;
      if (seen.has(key) || r.data.kind !== "user_message") continue;
      const tier = TurnTier.safeParse(r.data.input.tier);
      if (!tier.success) continue;
      seen.add(key);
      out.push({
        sessionId: r.sessionId,
        turnId: r.turnId,
        startedAt: r.startedAt ?? r.createdAt,
        tier: tier.data,
      });
    }
  }
  return out;
}
