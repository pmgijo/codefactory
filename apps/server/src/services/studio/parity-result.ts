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
/** One part of the business rules, when a capability is compared in parts (`parity-chunks.ts`). */
export const chunkKey = (n: number) => `main:${n}`;
const chunkOf = (key: string) => (key.startsWith("main:") ? Number(key.slice(5)) : null);
/** A failure from before checks were told apart: it stands for every check of the capability. */
export const ALL = "all";
export const STOPPED = "Stopped before it finished";

export const contractKey = (id: string) => `contract:${id}`;

/** "fresh" is the person's Recompare: every check, asked again even where an answer is saved. */
export type CompareMode = "skip-failed" | "only-failed" | "fresh";

export interface CheckKey {
  key: string;
  name: string;
  /** For a part of the business rules: the rules it holds. */
  rules?: string[];
}

export type CheckOutcome =
  | { ok: true; items: StudioParityItem[]; same?: string[] }
  | { ok: false; error: string };

/**
 * Failures saved before the business rules were compared in parts: a failed "main" stands for
 * every part.
 */
export function inParts(failed: StudioParity["failed"], keys: CheckKey[]): StudioParity["failed"] {
  const main = failed.find((f) => f.check === MAIN);
  if (!main) return failed;
  return [
    ...failed.filter((f) => f.check !== MAIN),
    ...keys
      .filter((k) => chunkOf(k.key) !== null)
      .map((k) => ({ ...main, check: k.key, name: k.name })),
  ];
}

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

/** Whether a point belongs to the check `key`. */
const ofCheck = (key: string) => {
  const n = chunkOf(key);
  return (i: StudioParityItem) =>
    n !== null
      ? !i.contractId && (i.chunk ?? 0) === n
      : key === MAIN
        ? !i.contractId
        : contractKey(i.contractId) === key;
};

/**
 * The entry with one finished check's result saved straight away, while the rest of its checks
 * still run: that check's points replace its earlier ones and its rules count as covered. A
 * restart then keeps it, and the map shows it as soon as it lands.
 */
export function keepCheck(
  p: StudioParity,
  check: CheckKey,
  outcome: Extract<CheckOutcome, { ok: true }>,
): StudioParity {
  const mine = ofCheck(check.key);
  const rules = new Set(check.rules ?? []);
  return {
    ...p,
    items: [...p.items.filter((i) => !mine(i)), ...outcome.items],
    covered: [...new Set([...p.covered, ...rules])],
    same: [
      ...new Set([
        ...p.same.filter((r) => !rules.has(r)),
        ...(outcome.same ?? []).filter((r) => rules.has(r)),
      ]),
    ],
    failed: p.failed.filter((f) => f.check !== check.key),
  };
}

/** The entry after a try: new points where a check finished, the earlier ones elsewhere. */
export function settleTry(
  prev: StudioParity,
  keys: CheckKey[],
  outcomes: Map<string, CheckOutcome>,
  finishedAt: string,
): StudioParity {
  const before = (key: string) => prev.items.filter(ofCheck(key));
  const was = new Map(inParts(prev.failed, keys).map((f) => [f.check, f]));
  const all = was.get(ALL);
  const items: StudioParityItem[] = [];
  const failed: StudioParity["failed"] = [];
  // The rules of the parts compared, and of them the ones said to be the same.
  const covered: string[] = [];
  const same: string[] = [];
  const prevCovered = new Set(prev.covered);
  const prevSame = new Set(prev.same);
  for (const { key, name, rules } of keys) {
    const o = outcomes.get(key);
    if (o?.ok) {
      items.push(...o.items);
      if (rules) {
        covered.push(...rules);
        const mine = new Set(rules);
        same.push(...(o.same ?? []).filter((r) => mine.has(r)));
      }
      continue;
    }
    items.push(...before(key));
    if (rules) {
      covered.push(...rules.filter((r) => prevCovered.has(r)));
      same.push(...rules.filter((r) => prevSame.has(r)));
    }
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
    provider: null,
    before: null,
    // Parts can name the same point; it is shown once.
    items: items.filter((i, k) => items.findIndex((j) => j.id === i.id) === k),
    covered: [...new Set(covered)],
    same: [...new Set(same)],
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
    provider: null,
    before: null,
    finishedAt: p.finishedAt ?? at,
    error: p.error ?? (p.before === "done" ? null : STOPPED),
  };
}
