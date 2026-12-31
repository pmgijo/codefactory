import type { StudioParity } from "@codefactory/contracts";
import { legacyRoot } from "./legacy-files";
import { withEvidence } from "./parity-evidence";
import { ALL, STOPPED } from "./parity-result";
import type { StudioService } from "./studio-service";

/** The history looked through, newest first, a few records at a time. */
const BATCH = 10;
const MAX_RECORDS = 400;

/**
 * Capabilities whose compare failed before failures were told check by check, or whose reason a
 * restart overwrote with "Stopped before it finished": the reason is found again. A failure with
 * its reason still on it is listed as is; for the others the newest real error in the history of
 * the record is used. Either way the person sees why, and Retry asks it again.
 */
export async function findReasons(studio: StudioService, projectId: string): Promise<void> {
  const doc = studio.doc(projectId);
  const known = new Map<string, string>();
  const lost = new Set<string>();
  for (const p of doc.parity) {
    if (p.status !== "failed" || p.failed.length > 0) continue;
    if (p.error && p.error !== STOPPED) known.set(p.capabilityId, p.error);
    else lost.add(p.capabilityId);
  }
  let before: number | null = null;
  for (let read = 0; lost.size > 0 && read < MAX_RECORDS; read += BATCH) {
    // The server answers between batches: each record is read whole.
    await new Promise<void>((resolve) => setImmediate(resolve));
    const rows = studio.deps.store.pastParity(projectId, before, BATCH);
    if (rows.length === 0) break;
    for (const row of rows) {
      for (const p of row.parity) {
        if (!lost.has(p.capabilityId) || p.status !== "failed") continue;
        const real = p.failed[0]?.error ?? (p.error && p.error !== STOPPED ? p.error : null);
        if (!real) continue;
        known.set(p.capabilityId, real);
        lost.delete(p.capabilityId);
      }
    }
    before = rows.at(-1)?.seq ?? null;
  }
  if (known.size === 0) return;
  studio.update(projectId, (d) => ({
    ...d,
    parity: d.parity.map((p): StudioParity => {
      const error = known.get(p.capabilityId);
      if (!error || p.status !== "failed" || p.failed.length > 0) return p;
      return {
        ...p,
        error,
        failed: [{ check: ALL, name: "The compare", error: error.slice(0, 500) }],
      };
    }),
  }));
}

/**
 * Saved compares checked for real evidence, once a server start: a point no real file shows, or
 * one not yet searched for across the whole app, reads as Unsure. Works from files on disk; no
 * agent is asked.
 */
export async function checkSavedEvidence(studio: StudioService, projectId: string): Promise<void> {
  const doc = studio.doc(projectId);
  const source = doc.sources.find((s) => s.kind === "legacy");
  if (!source) return;
  const current = studio.deps.project(projectId).path;
  let legacy: string;
  try {
    legacy = legacyRoot(current, source.path);
  } catch {
    return;
  }
  const roots = { current, legacy };
  const next = new Map<string, StudioParity["items"]>();
  for (const p of doc.parity) {
    if (p.status !== "done") continue;
    // The server answers between capabilities: each checks files on disk.
    await new Promise<void>((resolve) => setImmediate(resolve));
    const items = withEvidence(p.items, roots);
    if (items.some((i, k) => i !== p.items[k])) next.set(p.capabilityId, items);
  }
  if (next.size === 0) return;
  studio.update(projectId, (d) => ({
    ...d,
    parity: d.parity.map((p) => {
      const items = next.get(p.capabilityId);
      return items && p.status === "done" ? { ...p, items } : p;
    }),
  }));
}
