import type { StudioChange, StudioView } from "@codefactory/contracts";
import { codeBacked, disputed, isFact, kindOf, pathOf, sided } from "./review-model";
import { gapOf } from "./review-words";

/**
 * Review in three tiers, by how much attention a change needs, so a long changeset reads in
 * minutes: what needs the person's judgement, what is worth a quick look, and routine edits that
 * can go in together. Routine edits of one kind within a feature are bundled into one line
 * ("Update 12 descriptions"). Nothing is accepted without the person.
 */

export type Tier = "needs" | "quick" | "routine";

export const TIERS: Record<Tier, { label: string; help: string }> = {
  needs: {
    label: "Needs you",
    help: "Questions only you can answer. Pick an option for each.",
  },
  quick: {
    label: "Quick check",
    help: "New capabilities, and work that matters most. Worth a look each.",
  },
  routine: {
    label: "Routine",
    help: "What your code already does, and smaller work, with no specialist objecting. Safe to accept together.",
  },
};

export function tierOf(view: StudioView, c: StudioChange): Tier {
  const { doc } = view;
  // A change reworked from the person's note comes back to them first.
  if (c.rework) return "needs";
  // Only a real decision with options needs the person; an open concern is a quick look.
  if (sided(c)) return "needs";
  // A difference from the legacy app: one the check wasn't sure of needs a look at both sides.
  if (c.op === "add-bug") return c.parity?.confidence === "low" ? "needs" : "quick";
  if (disputed(doc, c)) return "quick";
  // What the code already does is a fact to keep; a capability nothing does yet is worth a look.
  if (c.op === "add-capability") return isFact(doc, c) ? "routine" : "quick";
  if (c.op === "add-epic" || c.op === "add-story")
    return gapOf(doc, c)?.impact === "high" ? "quick" : "routine";
  if (kindOf(c) === "retire") return "quick";
  if (c.op === "edit-capability" && c.fields?.state && !codeBacked(doc, c)) return "quick";
  if (c.op === "edit-capability" && c.fields?.name) return "quick";
  return "routine";
}

const RANK: Record<Tier, number> = { needs: 0, quick: 1, routine: 2 };

/**
 * Each change's tier, keeping a new capability and the work on it together: they sit in the
 * tier the most pressing of them needs, so the work never shows apart from its capability.
 */
function tiersOf(view: StudioView, changes: StudioChange[]): Map<string, Tier> {
  const own = new Map(changes.map((c) => [c.id, tierOf(view, c)]));
  const clusters = new Map<string, StudioChange[]>();
  for (const c of changes)
    if (c.op === "add-capability" && c.capabilityId) clusters.set(c.capabilityId, []);
  for (const c of changes) if (c.capabilityId) clusters.get(c.capabilityId)?.push(c);
  for (const members of clusters.values()) {
    const top = members
      .map((c) => own.get(c.id) as Tier)
      .reduce((a, b) => (RANK[b] < RANK[a] ? b : a), "routine" as Tier);
    for (const c of members) if (!c.rework && !sided(c)) own.set(c.id, top);
  }
  return own;
}

/** What a routine edit is, so edits of one kind in a feature share a line. */
type BundleKind = "keep" | "description" | "story" | "status";

function bundleKind(view: StudioView, c: StudioChange, linked: Set<string>): BundleKind | null {
  if (c.op === "add-capability")
    return isFact(view.doc, c) && !linked.has(c.capabilityId ?? "") ? "keep" : null;
  if (c.op === "edit-story") return "story";
  if (c.op !== "edit-capability" || !c.fields) return null;
  const keys = Object.keys(c.fields);
  if (keys.every((k) => k === "summary" || k === "gap")) return "description";
  if (keys.length === 1 && keys[0] === "state") return "status";
  return null;
}

const BUNDLE_LABEL: Record<BundleKind, (n: number) => string> = {
  keep: (n) => `Keep ${n} capabilities your code already does`,
  description: (n) => `Update ${n} descriptions`,
  story: (n) => `Reword ${n} stories`,
  status: (n) => `Update the status of ${n} capabilities`,
};

export type ReviewItem =
  | {
      type: "change";
      id: string;
      change: StudioChange;
      /** Work shown right under the new capability it belongs to. */
      under?: boolean;
    }
  | { type: "bundle"; id: string; label: string; feature: string; changes: StudioChange[] };

export interface ReviewGroup {
  key: string;
  /** The capability, or "" for a feature's routine bundles. */
  name: string;
  items: ReviewItem[];
}
export interface ReviewFeature {
  name: string;
  groups: ReviewGroup[];
}
export interface ReviewTier {
  tier: Tier;
  /** Changes in it, decided or not, and still waiting. */
  total: number;
  waiting: number;
  /** For "Needs you": one flat list. Otherwise by feature, then capability. */
  flat: ReviewItem[];
  features: ReviewFeature[];
  /** Selectable items in the order shown, for the keyboard. */
  order: ReviewItem[];
}

const single = (c: StudioChange): ReviewItem => ({ type: "change", id: c.id, change: c });

const ORDER: Partial<Record<StudioChange["op"], number>> = {
  "add-capability": 0,
  "add-epic": 1,
  "add-story": 2,
};

/** A feature's changes as one list: each capability first, then the work on it. */
function ordered(view: StudioView, changes: StudioChange[]): StudioChange[] {
  const name = (c: StudioChange) => pathOf(view.doc, c).capability;
  return [...changes].sort(
    (a, b) =>
      name(a).localeCompare(name(b)) ||
      (a.capabilityId ?? "").localeCompare(b.capabilityId ?? "") ||
      (ORDER[a.op] ?? 3) - (ORDER[b.op] ?? 3),
  );
}

function byFeature(view: StudioView, changes: StudioChange[], bundle: boolean): ReviewFeature[] {
  const features = new Map<string, StudioChange[]>();
  for (const c of changes) {
    const feature = pathOf(view.doc, c).feature || "Across the map";
    features.set(feature, [...(features.get(feature) ?? []), c]);
  }
  return [...features.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, cs]) => {
      const list = ordered(view, cs);
      const items = bundle ? bundled(view, name, list) : list.map(single);
      return { name, groups: [{ key: name, name: "", items: markUnder(items) }] };
    });
}

function markUnder(items: ReviewItem[]): ReviewItem[] {
  let parent: string | null = null;
  return items.map((i) => {
    if (i.type !== "change") {
      parent = null;
      return i;
    }
    const c = i.change;
    if (c.op === "add-capability") {
      parent = c.capabilityId;
      return i;
    }
    const under = (c.op === "add-epic" || c.op === "add-story") && c.capabilityId === parent;
    if (!under) parent = null;
    return { ...i, under };
  });
}

/** A feature's routine changes: one line per kind when there are several, else each alone. */
function bundled(view: StudioView, feature: string, changes: StudioChange[]): ReviewItem[] {
  const withWork = new Set(
    changes.filter((c) => c.op !== "add-capability" && c.capabilityId).map((c) => c.capabilityId),
  );
  const kinds = new Map<BundleKind, StudioChange[]>();
  const alone: ReviewItem[] = [];
  for (const c of changes) {
    const k = c.status === "pending" ? bundleKind(view, c, withWork as Set<string>) : null;
    if (k) kinds.set(k, [...(kinds.get(k) ?? []), c]);
    else alone.push(single(c));
  }
  const bundles = [...kinds.entries()].flatMap(([k, cs]): ReviewItem[] =>
    cs.length > 1
      ? [
          {
            type: "bundle",
            id: `bundle:${feature}:${k}`,
            label: BUNDLE_LABEL[k](cs.length),
            feature,
            changes: cs,
          },
        ]
      : cs.map(single),
  );
  return [...bundles, ...alone];
}

export function buildTiers(view: StudioView, changes: StudioChange[]): ReviewTier[] {
  const tiers = tiersOf(view, changes);
  return (["needs", "quick", "routine"] as const).map((tier) => {
    const mine = changes.filter((c) => tiers.get(c.id) === tier);
    const flat = tier === "needs" ? mine.map(single) : [];
    const features = tier === "needs" ? [] : byFeature(view, mine, tier === "routine");
    return {
      tier,
      total: mine.length,
      waiting: mine.filter((c) => c.status === "pending").length,
      flat,
      features,
      order: [...flat, ...features.flatMap((f) => f.groups.flatMap((g) => g.items))],
    };
  });
}

/** The changes an item stands for. */
export const changesOf = (item: ReviewItem) =>
  item.type === "change" ? [item.change] : item.changes;
