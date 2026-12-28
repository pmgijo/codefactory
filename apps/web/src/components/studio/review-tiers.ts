import { STUDIO_CODE_SOURCE, type StudioChange, type StudioView } from "@codefactory/contracts";
import { disputed, kindOf, pathOf, sided } from "./review-model";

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
    help: "Sources or specialists disagree. Read these and choose.",
  },
  quick: {
    label: "Quick check",
    help: "New capabilities, epics and stories, merges, and status changes the code doesn't show. Worth a glance each.",
  },
  routine: {
    label: "Routine",
    help: "Descriptions, wording, and status changes the code confirms, with no specialist objecting. Safe to accept together.",
  },
};

const codeBacked = (view: StudioView, c: StudioChange) =>
  view.doc.evidence.some((e) => c.evidence.includes(e.id) && e.sourceId === STUDIO_CODE_SOURCE);

export function tierOf(view: StudioView, c: StudioChange): Tier {
  // A change reworked from the person's note comes back to them first.
  if (c.rework) return "needs";
  if (sided(c) || disputed(view.doc, c)) return "needs";
  const kind = kindOf(c);
  if (kind === "new" || kind === "retire") return "quick";
  if (c.op === "edit-capability" && c.fields?.state && !codeBacked(view, c)) return "quick";
  if (c.op === "edit-capability" && c.fields?.name) return "quick";
  return "routine";
}

/** What a routine edit is, so edits of one kind in a feature share a line. */
type BundleKind = "description" | "story" | "status";

function bundleKind(c: StudioChange): BundleKind | null {
  if (c.op === "edit-story") return "story";
  if (c.op !== "edit-capability" || !c.fields) return null;
  const keys = Object.keys(c.fields);
  if (keys.every((k) => k === "summary" || k === "gap")) return "description";
  if (keys.length === 1 && keys[0] === "state") return "status";
  return null;
}

const BUNDLE_LABEL: Record<BundleKind, (n: number) => string> = {
  description: (n) => `Update ${n} descriptions`,
  story: (n) => `Reword ${n} stories`,
  status: (n) => `Update the status of ${n} capabilities`,
};

export type ReviewItem =
  | { type: "change"; id: string; change: StudioChange }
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

function byFeature(view: StudioView, changes: StudioChange[], bundle: boolean): ReviewFeature[] {
  const features = new Map<string, Map<string, StudioChange[]>>();
  for (const c of changes) {
    const path = pathOf(view.doc, c);
    const feature = path.feature || "Across the map";
    const key = bundle ? "" : (c.capabilityId ?? "");
    const groups = features.get(feature) ?? new Map<string, StudioChange[]>();
    groups.set(key, [...(groups.get(key) ?? []), c]);
    features.set(feature, groups);
  }
  return [...features.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, groups]) => ({
      name,
      groups: [...groups.entries()]
        .map(([key, cs]) => ({
          key: `${name}:${key}`,
          name: key
            ? pathOf(view.doc, cs[0] as StudioChange).capability || "Across the feature"
            : "",
          items: bundle ? bundled(name, cs) : cs.map(single),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }));
}

/** A feature's routine edits: one line per kind when there are several, else each alone. */
function bundled(feature: string, changes: StudioChange[]): ReviewItem[] {
  const kinds = new Map<BundleKind, StudioChange[]>();
  const alone: ReviewItem[] = [];
  for (const c of changes) {
    const k = c.status === "pending" ? bundleKind(c) : null;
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
  return (["needs", "quick", "routine"] as const).map((tier) => {
    const mine = changes.filter((c) => tierOf(view, c) === tier);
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
