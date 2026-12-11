import {
  type FactoryFindingResult,
  type FactoryItem,
  type FactoryItemStage,
  FINDING_ATTEMPTS_MAX,
  FINDING_SETTLE_DAYS,
  findingFingerprint,
  findingKey,
  type SecurityFinding,
} from "@codefactory/contracts";

/**
 * Which open findings of a scan tool the Automated Workflow leaves out of its next batch, from what
 * earlier batches did with them (`FactoryItem.findingResults`). The tool is the source of truth
 * for what is open, but it marks a fix resolved only after it scans the merged default branch, and
 * keeps reporting a finding a builder left on purpose. So a finding is left out:
 *
 * - while a batch holds it (waiting, being built, in review, with an open pull request);
 * - after a batch fixed it, for `FINDING_SETTLE_DAYS`, for the tool to scan again;
 * - after a batch failed with it, for the same time, before another try;
 * - while it looks as it did when a builder left it on purpose (a false positive, no fixed version
 *   yet), or when a person rejected the batch: a fixed version appearing or a change of severity
 *   makes it worth another try;
 * - for good, once `FINDING_ATTEMPTS_MAX` batches tried to fix it (merged as fixed, failed or
 *   reverted) and the tool still reports it: a person takes it from there.
 */

/** Stages of a batch still at work, or with an open pull request: its findings stay taken. */
const IN_FLIGHT: FactoryItemStage[] = [
  "candidate",
  "backlog",
  "building",
  "verifying",
  "watching",
  "escalated",
];
/** Stages of a batch that tried a fix: each counts as one attempt at its findings. */
const TRIED: FactoryItemStage[] = ["merged", "failed", "reverted"];
/** Stages whose fix is given time to show up in the tool before another batch tries. */
const SETTLING: FactoryItemStage[] = ["merged", "failed"];

/** Why a finding is left out of the next batch. */
export type LeftOutWhy = "in_flight" | "settling" | "left" | "rejected" | "tried";

/** The open findings to leave out of the next batch, each with why, and how many for each reason. */
export interface FindingsLeftOut {
  keys: Map<string, LeftOutWhy>;
  counts: Record<LeftOutWhy, number>;
  /** The batch behind each reason (the latest try, for `tried`), and why a builder left it. */
  by: Map<string, { item: FactoryItem; reason: string | null }>;
}

/** The findings an item took, with what became of each (`findings` alone on older batches). */
export function itemFindingResults(item: FactoryItem): FactoryFindingResult[] {
  if (item.findingResults.length > 0) return item.findingResults;
  return item.findings.map((f) => ({ ...f, seen: "", outcome: "pending", reason: null }));
}

/**
 * Which of `open` (the tool's current open findings) to leave out of the next batch, from the
 * batches `items` of the same tool.
 */
export function findingsLeftOut(
  items: readonly FactoryItem[],
  open: readonly SecurityFinding[],
  now: Date,
): FindingsLeftOut {
  const since = now.getTime() - FINDING_SETTLE_DAYS * 86_400_000;
  const current = new Map(open.map((f) => [findingKey(f), findingFingerprint(f)]));
  const keys = new Map<string, LeftOutWhy>();
  const by = new Map<string, { item: FactoryItem; reason: string | null }>();
  const attempts = new Map<string, number>();
  const lastTry = new Map<string, FactoryItem>();
  // Strongest reason first, so a finding in flight is never reported as merely settling.
  const rank: Record<LeftOutWhy, number> = {
    in_flight: 5,
    rejected: 4,
    left: 3,
    tried: 2,
    settling: 1,
  };
  const leave = (key: string, why: LeftOutWhy, item: FactoryItem, reason: string | null = null) => {
    const was = keys.get(key);
    if (was && rank[why] <= rank[was]) return;
    keys.set(key, why);
    by.set(key, { item, reason });
  };
  for (const item of items) {
    const finishedAt = Date.parse(item.finishedAt ?? item.updatedAt);
    for (const r of itemFindingResults(item)) {
      const key = findingKey(r);
      // Unchanged since the batch took it; a batch from before fingerprints counts as unchanged.
      const unchanged = r.seen === "" || current.get(key) === r.seen;
      if (IN_FLIGHT.includes(item.stage)) leave(key, "in_flight", item);
      else if (item.stage === "rejected") {
        // A person said no to this batch: not again until the tool reports it differently.
        if (r.seen !== "" && unchanged) leave(key, "rejected", item);
      } else if (r.outcome === "left" && TRIED.includes(item.stage)) {
        if (unchanged) leave(key, "left", item, r.reason);
      } else if (TRIED.includes(item.stage)) {
        attempts.set(key, (attempts.get(key) ?? 0) + 1);
        const last = lastTry.get(key);
        if (!last || (last.finishedAt ?? last.updatedAt) < (item.finishedAt ?? item.updatedAt))
          lastTry.set(key, item);
        if (SETTLING.includes(item.stage) && !(finishedAt < since)) leave(key, "settling", item);
      }
    }
  }
  for (const [key, n] of attempts) {
    const item = lastTry.get(key);
    if (n >= FINDING_ATTEMPTS_MAX && item) leave(key, "tried", item);
  }
  const counts: Record<LeftOutWhy, number> = {
    in_flight: 0,
    settling: 0,
    left: 0,
    rejected: 0,
    tried: 0,
  };
  // Only what the tool still reports matters: a finding it dropped is resolved.
  for (const key of [...keys.keys()]) {
    if (current.has(key)) continue;
    keys.delete(key);
    by.delete(key);
  }
  for (const why of keys.values()) counts[why] += 1;
  return { keys, counts, by };
}

/** The findings of a new batch, each as the tool reports it now. */
export function newFindingResults(batch: readonly SecurityFinding[]): FactoryFindingResult[] {
  return batch.map((f) => ({
    source: f.source,
    id: f.id,
    seen: findingFingerprint(f),
    outcome: "pending",
    reason: null,
  }));
}
