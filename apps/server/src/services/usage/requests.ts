import type { ModelMultiplier } from "@codefactory/contracts";
import { and, eq, gte, lt } from "drizzle-orm";
import type { Db } from "../../db/client";
import { sessions, turns } from "../../db/schema";
import { usageLedger } from "../../db/schema-usage";
import { dayKey, utcWindow } from "./aggregate";
import { normalizeModel } from "./prices";

/**
 * Requests for `requests` and `credits` budgets (§12.6): one per turn CodeFactory started (a
 * user or agent prompt, compactions included), whether or not the provider reported usage for
 * it. Tool calls inside a turn are not requests of their own.
 */
export interface RequestRow {
  provider: string;
  /** The model the turn's usage was recorded under, else the session's model. */
  model: string;
  /** Local day the turn started on. */
  day: string;
}

/** Turns started on local days `from` to `to` (a generous UTC window; filter by `day`). */
export function requestRows(db: Db, from: string, to: string, timeZone: string): RequestRow[] {
  const { start, end } = utcWindow(from, to);
  return db
    .select({
      provider: sessions.provider,
      sessionModel: sessions.model,
      ledgerModel: usageLedger.model,
      startedAt: turns.startedAt,
    })
    .from(turns)
    .innerJoin(sessions, eq(sessions.id, turns.sessionId))
    .leftJoin(
      usageLedger,
      and(eq(usageLedger.sessionId, turns.sessionId), eq(usageLedger.turnId, turns.id)),
    )
    .where(and(gte(turns.startedAt, start), lt(turns.startedAt, end)))
    .all()
    .map((r) => ({
      provider: r.provider,
      model: r.ledgerModel ?? r.sessionModel ?? "default",
      day: dayKey(r.startedAt, timeZone),
    }));
}

/**
 * A model's credits per request: the user's table only (none are bundled), an exact id match,
 * else the longest entry the id starts with at a `-` boundary. Null when nothing matches.
 */
export function findMultiplier(
  provider: string,
  model: string,
  table: ModelMultiplier[],
): ModelMultiplier | null {
  const id = normalizeModel(model);
  const candidates = table.filter((m) => m.provider === provider);
  const exact = candidates.find((m) => normalizeModel(m.model) === id);
  if (exact) return exact;
  let best: ModelMultiplier | null = null;
  for (const m of candidates) {
    const key = normalizeModel(m.model);
    if (id.startsWith(`${key}-`) && key.length > normalizeModel(best?.model ?? "").length) {
      best = m;
    }
  }
  return best;
}
