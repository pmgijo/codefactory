import { CHECK_RUN_NOTICE, CheckRunData } from "@codefactory/contracts";
import { and, eq } from "drizzle-orm";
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
