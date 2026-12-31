import type { StudioParity, StudioParityItem } from "@codefactory/contracts";

/**
 * How one capability's compare settles, check by check. A capability is compared by a few checks:
 * "main" (its business rules) and one per call to a system that doesn't change. A check that
 * finished gives its points; one that failed keeps the points it gave before and is listed under
 * `failed` with why, so the work that finished is never thrown away; the capability reads as
 * not compared until every check has finished. A failing check is asked again only on the
 * person's Retry ("only-failed"); every other compare leaves it be.
 */

export const MAIN = "main";
/** A failure from before checks were told apart: it stands for every check of the capability. */
export const ALL = "all";
export const STOPPED = "Stopped before it finished";

export const contractKey = (id: string) => `contract:${id}`;

/** "fresh" is the person's Recompare: every check, asked again even where an answer is saved. */
export type CompareMode = "skip-failed" | "only-failed" | "fresh";

export interface CheckKey {
  key: string;
  name: string;
}

export type CheckOutcome = { ok: true; items: StudioParityItem[] } | { ok: false; error: string };

/** The checks to ask in this try. */
export function checksToRun(
  failed: StudioParity["failed"],
  keys: CheckKey[],
  mode: CompareMode,
): Set<string> {
  if (mode === "fresh") return new Set(keys.map((k) => k.key));
  const bad = new Set(failed.map((f) => f.check));
  if (bad.has(ALL)) return new Set(mode === "only-failed" ? keys.map((k) => k.key) : []);
  return new Set(
    keys.map((k) => k.key).filter((k) => (mode === "only-failed" ? bad.has(k) : !bad.has(k))),
  );
}

/** The entry after a try: new points where a check finished, the earlier ones elsewhere. */
export function settleTry(
  prev: StudioParity,
  keys: CheckKey[],
  outcomes: Map<string, CheckOutcome>,
  finishedAt: string,
): StudioParity {
  const before = (key: string) =>
    prev.items.filter((i) => (key === MAIN ? !i.contractId : contractKey(i.contractId) === key));
  const was = new Map(prev.failed.map((f) => [f.check, f]));
  const all = was.get(ALL);
  const items: StudioParityItem[] = [];
  const failed: StudioParity["failed"] = [];
  for (const { key, name } of keys) {
    const o = outcomes.get(key);
    if (o?.ok) {
      items.push(...o.items);
      continue;
    }
    items.push(...before(key));
    if (o) failed.push({ check: key, name, error: o.error.slice(0, 500) });
    else {
      const f = was.get(key) ?? (all ? { check: key, name, error: all.error } : undefined);
      if (f) failed.push(f);
    }
  }
  return {
    ...prev,
    // Done only when every check finished: a compare with a failed check is never shown as done.
    status: failed.length > 0 ? "failed" : "done",
    finishedAt,
    steps: null,
    before: null,
    items,
    failed,
    error: failed[0]?.error ?? null,
  };
}

/**
 * A compare that stopped before it finished (Stop, or the server restarting) puts the entry
 * back as it was before the run: compared stays compared, failures keep their reasons, and one
 * never compared reads as not compared yet.
 */
export function restoreStopped(p: StudioParity, at: string): StudioParity {
  if (p.status !== "checking") return p;
  return {
    ...p,
    status: p.before ?? "failed",
    steps: null,
    before: null,
    finishedAt: p.finishedAt ?? at,
    error: p.error ?? (p.before === "done" ? null : STOPPED),
  };
}
