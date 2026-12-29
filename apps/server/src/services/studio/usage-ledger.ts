import { randomUUID } from "node:crypto";
import { STUDIO_NO_USAGE, type StudioView } from "@codefactory/contracts";
import { and, eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { usageLedger } from "../../db/schema";
import type { CompleteUsage } from "../utility";

/**
 * Studio's agent calls in the usage ledger, the same ledger sessions write: one row per call,
 * source `studio`, under one ledger session per project (`studio:<projectId>`). Usage then counts
 * them with everything else, and Studio reads its own totals back from it.
 */

export const studioLedgerSession = (projectId: string) => `studio:${projectId}`;

export function recordStudioUsage(
  db: Db,
  projectId: string,
  job: string,
  u: CompleteUsage,
  now: Date,
): void {
  const ts = now.toISOString();
  db.insert(usageLedger)
    .values({
      sessionId: studioLedgerSession(projectId),
      turnId: randomUUID(),
      threadId: job,
      projectId,
      provider: u.provider,
      model: u.model,
      role: "agent",
      source: "studio",
      automationId: null,
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
      cacheReadTokens: u.cacheReadTokens,
      cacheWriteTokens: u.cacheWriteTokens,
      reasoningTokens: 0,
      reportedCostUsd: u.costUsd,
      ts,
      updatedAt: ts,
    })
    .run();
}

/** Studio's tokens and reported cost on a project: all time, and since the 1st of this month. */
export function studioUsageTotals(db: Db, projectId: string, now: Date): StudioView["usage"] {
  const rows = db
    .select({
      input: usageLedger.inputTokens,
      cacheRead: usageLedger.cacheReadTokens,
      cacheWrite: usageLedger.cacheWriteTokens,
      output: usageLedger.outputTokens,
      cost: usageLedger.reportedCostUsd,
      ts: usageLedger.ts,
      model: usageLedger.model,
    })
    .from(usageLedger)
    .where(and(eq(usageLedger.projectId, projectId), eq(usageLedger.source, "studio")))
    .all();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const total = { ...STUDIO_NO_USAGE };
  const month = { ...STUDIO_NO_USAGE };
  const models = new Map<string, number>();
  for (const r of rows) {
    if (r.ts >= monthStart) models.set(r.model, (models.get(r.model) ?? 0) + 1);
    for (const t of r.ts >= monthStart ? [total, month] : [total]) {
      t.calls++;
      t.inputTokens += r.input + r.cacheRead + r.cacheWrite;
      t.outputTokens += r.output;
      if (r.cost !== null) t.costUsd = Math.round(((t.costUsd ?? 0) + r.cost) * 1e6) / 1e6;
    }
  }
  return {
    total,
    month,
    models: [...models]
      .map(([model, calls]) => ({ model, calls }))
      .sort((a, b) => b.calls - a.calls),
  };
}
