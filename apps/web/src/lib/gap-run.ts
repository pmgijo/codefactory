import type { StudioView } from "@codefactory/contracts";

/**
 * When gap analysis last finished, and what changed in its inputs since: the new app's code read,
 * the old app read, or the vision. Decisions and Backlog say so, so a list from an older run is
 * never taken for the current one.
 */

/** When the last gap analysis finished, whole or by area; null when none ever has. */
export function lastGapRun(doc: StudioView["doc"]): string | null {
  const times = [
    ...doc.scans.filter((s) => s.status === "done").map((s) => s.finishedAt),
    ...doc.areaWork.filter((w) => w.status === "done").map((w) => w.finishedAt),
  ].filter((t): t is string => Boolean(t));
  return times.sort().at(-1) ?? null;
}

/** What changed since the last gap analysis, in words; null when nothing did or none ran. */
export function gapStale(view: StudioView): { at: string; changed: string[] } | null {
  const at = lastGapRun(view.doc);
  if (!at) return null;
  const after = (t: string | null | undefined) => Boolean(t && t > at);
  const cb = view.doc.codebase;
  const oldRead = view.legacy.inventory
    .map((m) => m.scannedAt)
    .sort()
    .at(-1);
  const changed = [
    cb?.status === "done" && after(cb.finishedAt) ? "the new app was read again" : "",
    after(oldRead) ? "the old app was read again" : "",
    after(view.vision.changedAt) ? "the vision changed" : "",
  ].filter(Boolean);
  return changed.length > 0 ? { at, changed } : null;
}

/** "a, b and c" */
export function andList(items: string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
