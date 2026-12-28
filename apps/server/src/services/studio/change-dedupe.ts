import type { StudioChange, StudioDoc } from "@codefactory/contracts";

/**
 * Keeps the changes waiting in Review free of duplicates: two changes of the same kind on the
 * same target (capability, epic or story) with the same or nearly the same title are one change.
 * The merged change keeps the fuller reason and every finding and debate turn of both. A waiting
 * change that repeats one the person already accepted is dropped.
 */

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);

/** The same title, or one whose words nearly all appear in the other. */
function similar(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  if (x.join(" ") === y.join(" ")) return true;
  if (x.length === 0 || y.length === 0) return false;
  const ys = new Set(y);
  const shared = x.filter((w) => ys.has(w)).length;
  return shared / Math.max(x.length, y.length) >= 0.8;
}

/** Where a change lands: its kind and the item it changes or adds under. */
const target = (c: StudioChange) =>
  [c.op, c.domain.toLowerCase(), c.capabilityId ?? "", c.epicId ?? "", c.storyId ?? ""].join("|");

function same(a: StudioChange, b: StudioChange): boolean {
  return target(a) === target(b) && similar(a.title, b.title);
}

function merge(a: StudioChange, b: StudioChange): StudioChange {
  return {
    ...a,
    why: b.why.length > a.why.length ? b.why : a.why,
    evidence: [...new Set([...a.evidence, ...b.evidence])],
    debate: [...new Set([...a.debate, ...b.debate])],
  };
}

/** Waiting changes with duplicates merged, newest first kept; decided changes as they are. */
export function dedupeChanges(changes: StudioChange[]): StudioChange[] {
  const accepted = changes.filter((c) => c.status === "accepted");
  const pending: StudioChange[] = [];
  for (const c of changes) {
    if (c.status !== "pending") continue;
    if (accepted.some((a) => same(a, c))) continue;
    const at = pending.findIndex((p) => same(p, c));
    if (at < 0) pending.push(c);
    else pending[at] = merge(pending[at] as StudioChange, c);
  }
  const kept = new Set(pending.map((c) => c.id));
  return changes.flatMap((c) => {
    if (c.status !== "pending") return [c];
    if (!kept.has(c.id)) return [];
    return [pending.find((p) => p.id === c.id) as StudioChange];
  });
}

/**
 * The record with its waiting changes tidied: duplicates merged, changes that change no text
 * dropped, and a reason that is only the panel's summary of the whole run cleared (earlier runs
 * copied it onto every change). Unchanged when there was nothing to tidy.
 */
export function settleDuplicates(doc: StudioDoc): StudioDoc {
  const runWide = new Set(
    doc.domains.flatMap((d) =>
      d.capabilities.flatMap((c) => [
        c.decision?.agreed,
        ...c.epics.map((e) => e.decision?.agreed),
      ]),
    ),
  );
  runWide.delete(undefined);
  runWide.delete("");
  let touched = false;
  const tidied = doc.changes.flatMap((c) => {
    if (c.status !== "pending") return [c];
    if (c.before !== null && c.before === c.after) {
      touched = true;
      return [];
    }
    if (c.why && runWide.has(c.why)) {
      touched = true;
      return [{ ...c, why: "" }];
    }
    return [c];
  });
  const changes = dedupeChanges(tidied);
  if (!touched && changes.length === doc.changes.length) return doc;
  return { ...doc, changes };
}
