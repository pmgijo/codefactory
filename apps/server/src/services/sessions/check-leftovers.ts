import { CHECK_RUN_NOTICE, CheckRunData } from "@codefactory/contracts";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { items } from "../../db/schema";
import type { ActiveRun } from "./check-card";

/**
 * The check runs a restart left with a card still running: runs live in memory, so nothing will
 * ever finish them. The checks loop marks each interrupted and cancels its check on the runner.
 */
export function leftoverRuns(db: Db): Array<{ sessionId: string; run: ActiveRun }> {
  const rows = db
    .select()
    .from(items)
    .where(and(eq(items.kind, "notice"), eq(items.status, "in_progress")))
    .all()
    .filter((r) => r.data.kind === "notice" && r.data.code === CHECK_RUN_NOTICE);
  const runs: Array<{ sessionId: string; run: ActiveRun }> = [];
  for (const row of rows) {
    const item = row.data;
    const parsed = item.kind === "notice" ? CheckRunData.safeParse(item.data) : undefined;
    if (!parsed?.success) continue;
    runs.push({
      sessionId: row.sessionId,
      run: {
        threadId: row.threadId,
        turnId: row.turnId,
        data: parsed.data,
        gates: [],
        checkpoint: null,
      },
    });
  }
  return runs;
}

/**
 * The session's most recent finished check run in which a check failed or timed out, other than
 * the card of `exceptTurnId`: what a stop that ran no checks itself (a round that changed
 * nothing) has to show. Undefined when the session has none.
 */
export function latestFailedRun(
  db: Db,
  sessionId: string,
  exceptTurnId: string,
): CheckRunData | undefined {
  const rows = db
    .select()
    .from(items)
    .where(and(eq(items.sessionId, sessionId), eq(items.kind, "notice")))
    .orderBy(desc(items.updatedAt), desc(items.position))
    .all();
  for (const row of rows) {
    const item = row.data;
    if (item.kind !== "notice" || item.code !== CHECK_RUN_NOTICE) continue;
    if (row.turnId === exceptTurnId) continue;
    const parsed = CheckRunData.safeParse(item.data);
    if (!parsed.success) continue;
    const failed = parsed.data.checks.some(
      (c) => c.status === "failed" || c.status === "timed_out",
    );
    if (failed) return parsed.data;
  }
  return undefined;
}
