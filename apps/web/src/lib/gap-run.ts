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

const HOUR = 3_600_000;

/** A length of time as a rough range, never more exact than it can be. */
export function roughly(ms: number): string {
  if (ms < 0.75 * HOUR) return "under an hour";
  if (ms < 2 * HOUR) return "an hour or two";
  if (ms < 8 * HOUR) return `about ${Math.round(ms / HOUR)} hours`;
  if (ms < 24 * HOUR) return "most of a day";
  return "more than a day";
}

const took = (s: { startedAt: string; finishedAt: string | null }) =>
  s.finishedAt ? Date.parse(s.finishedAt) - Date.parse(s.startedAt) : Number.NaN;

/**
 * How long Run all is likely to take here, as a rough range: from the areas checked so far (their
 * average, times the areas), else the last full run, else the size of what it compares.
 */
export function runAllEstimate(view: StudioView): string {
  const { doc } = view;
  const areas = doc.areas.filter((a) => a.kind === "area").length;
  const areaTimes = doc.areaWork
    .filter((w) => w.status === "done")
    .map(took)
    .filter((t) => Number.isFinite(t) && t > 0);
  if (areaTimes.length > 0 && areas > 0) {
    const each = areaTimes.reduce((a, b) => a + b, 0) / areaTimes.length;
    return `${roughly(each * areas)}, going by the areas checked so far`;
  }
  const last = doc.scans.find((s) => s.status === "done" && !s.areaId && !s.focus);
  const lastTime = last ? took(last) : Number.NaN;
  if (Number.isFinite(lastTime) && lastTime > 0)
    return `${roughly(lastTime)}, going by the last full run`;
  const features = view.legacy.inventory.reduce((n, m) => n + m.features.length, 0);
  const caps = doc.domains.reduce((n, d) => n + d.capabilities.length, 0);
  const size = features + caps * 5;
  return size < 400 ? "under an hour" : size < 2_000 ? "a few hours" : "more than a day";
}
