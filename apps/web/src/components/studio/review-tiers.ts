import type { StudioChange, StudioView } from "@codefactory/contracts";
import { isFact, pathOf, sided } from "./review-model";
import { gapOf } from "./review-words";

/**
 * The gaps to decide on, in three groups: questions only the person can answer, the few most
 * valuable gaps to start with, and the rest by area. Edits of one kind within a feature are
 * bundled into one line ("Update 12 descriptions"). Nothing is accepted without the person.
 */

export type Tier = "needs" | "quick" | "routine";

/** How many gaps lead the page. */
export const TOP = 5;

export const TIERS: Record<Tier, { label: string; help: string }> = {
  needs: {
    label: "Needs your answer",
    help: "Questions only you can settle. Pick an option for each.",
  },
  quick: {
    label: "Start with these",
    help: "The most valuable gaps, best first.",
  },
  routine: {
    label: "The rest, by area",
    help: "Worth doing, after the ones above.",
  },
};

const IMPACT = { high: 3, medium: 2, low: 1 } as const;

/** How much a change is worth, to put the best first: its own score, else its gap's impact. */
function worth(view: StudioView, c: StudioChange): number {
  const gap = gapOf(view.doc, c);
  return (c.value ?? 0) * 10 + (gap ? IMPACT[gap.impact] : 0);
}

/** What a person can say yes to as work, rather than a fact or a rewording to keep the map right. */
function isGap(view: StudioView, c: StudioChange): boolean {
  return (
    c.op === "add-epic" ||
    c.op === "add-story" ||
    c.op === "add-bug" ||
    (c.op === "add-capability" && !isFact(view.doc, c))
  );
}

/** What is decided together: a capability's changes, else the change alone. */
const clusterOf = (c: StudioChange) => c.capabilityId ?? c.id;

interface Placed {
  tier: Map<string, Tier>;
  /** The leading gaps' clusters, best first. */
  top: string[];
}

/** Each change's group; a new capability and the work on it stay together. */
function place(view: StudioView, changes: StudioChange[]): Placed {
  const asks = (c: StudioChange) =>
    Boolean(c.rework) || sided(c) || (c.op === "add-bug" && c.parity?.confidence === "low");
  const score = new Map<string, number>();
  for (const c of changes)
    if (!asks(c) && isGap(view, c))
      score.set(clusterOf(c), Math.max(score.get(clusterOf(c)) ?? 0, worth(view, c)));
  const top = [...score]
    .sort(([, a], [, b]) => b - a)
    .slice(0, TOP)
    .map(([k]) => k);
  const tier = new Map<string, Tier>();
  for (const c of changes)
    tier.set(
      c.id,
      asks(c) ? "needs" : top.includes(clusterOf(c)) && isGap(view, c) ? "quick" : "routine",
    );
  return { tier, top };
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
  /** Questions and the leading gaps: one list, in order. The rest: by feature, then capability. */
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
  const { tier: tiers, top } = place(view, changes);
  return (["needs", "quick", "routine"] as const).map((tier) => {
    const mine = changes.filter((c) => tiers.get(c.id) === tier);
    const flat =
      tier === "needs"
        ? mine.map(single)
        : tier === "quick"
          ? markUnder(
              top.flatMap((k) =>
                ordered(
                  view,
                  mine.filter((c) => clusterOf(c) === k),
                ).map(single),
              ),
            )
          : [];
    const features = tier === "routine" ? byFeature(view, mine, true) : [];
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
