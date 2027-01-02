import { z } from "zod";
import { Timestamp } from "./common";

/**
 * Ground truth for where each old feature belongs: the person's own call on which capability of the
 * new map a feature of the old app is (or that none is), kept apart from the gap ground truth
 * (`evals-gold.ts`), which judges rules. An agent drafts each feature's capability elsewhere and
 * the draft is imported as unreviewed; the person marks each right or wrong, picking the right
 * capability where it is wrong. Matching (old features to new capabilities) is then scored against
 * their calls on every view, with no agent asked: a feature it left out, one it gave a capability
 * that should have none, and one it put in the wrong place.
 */

const Text = (max: number) => z.string().trim().max(max);

/** The capability "none": the feature has no place on the new map. */
export const MAPPING_NONE = "none";

/** A capability id, or "none". */
const Place = Text(200).min(1);

export const MappingItem = z.object({
  /** The old feature's id: stable, so a new import keeps the person's review. */
  id: Text(60).min(1),
  feature: Text(300).default(""),
  module: Text(1_000).default(""),
  /** The drafted capability, or "none". */
  draft: Place,
  confidence: z.enum(["high", "medium", "low"]).default("medium"),
  why: Text(600).default(""),
  review: z.enum(["right", "wrong"]).nullable().default(null),
  /** Where the draft is wrong: the right capability, or "none". */
  truth: Place.nullable().default(null),
  note: Text(1_000).default(""),
  reviewedAt: Timestamp.nullable().default(null),
});
export type MappingItem = z.infer<typeof MappingItem>;

export const MappingSet = z.object({
  importedAt: Timestamp.nullable().default(null),
  items: z.array(MappingItem).max(5_000).default([]),
});
export type MappingSet = z.infer<typeof MappingSet>;

/** A capability the person can pick, with its area. */
export const MappingOption = z.object({
  capabilityId: Text(200).min(1),
  name: Text(300).min(1),
  area: Text(300).default(""),
});
export type MappingOption = z.infer<typeof MappingOption>;

/** How matching did against the person's calls. */
export const MappingScore = z.object({
  /** Reviewed features scored. */
  total: z.int().min(0),
  right: z.int().min(0),
  /** Has a capability, but matching gave it none. */
  leftOut: z.int().min(0),
  /** Has none, but matching gave it one. */
  invented: z.int().min(0),
  /** Matching gave it another capability than the right one. */
  misplaced: z.int().min(0),
  misses: z
    .array(
      z.object({
        id: Text(60),
        feature: Text(300),
        truth: Place,
        got: Place,
        kind: z.enum(["left-out", "invented", "misplaced"]),
      }),
    )
    .max(5_000)
    .default([]),
});
export type MappingScore = z.infer<typeof MappingScore>;

/** Load drafted capabilities as unreviewed items; reviews of the same features are kept. */
export const ImportMappingRequest = z.object({
  items: z
    .array(
      MappingItem.pick({
        id: true,
        feature: true,
        module: true,
        draft: true,
        confidence: true,
        why: true,
      }),
    )
    .min(1)
    .max(5_000),
});
export type ImportMappingRequest = z.infer<typeof ImportMappingRequest>;

/** Review one item; `review` null clears it, and with "wrong", `truth` is the right capability. */
export const ReviewMappingRequest = z.object({
  itemId: Text(60).min(1),
  review: z.enum(["right", "wrong"]).nullable(),
  truth: Place.nullable().default(null),
  note: Text(1_000).default(""),
});
export type ReviewMappingRequest = z.infer<typeof ReviewMappingRequest>;

/** Mark many drafts right at once (the ones a filter shows). */
export const ReviewManyMappingRequest = z.object({
  itemIds: z.array(Text(60).min(1)).min(1).max(5_000),
});
export type ReviewManyMappingRequest = z.infer<typeof ReviewManyMappingRequest>;

/** The capability the person stands behind, or null while unreviewed (or wrong with none given). */
export function mappingTruth(i: MappingItem): string | null {
  if (i.review === "right") return i.draft;
  if (i.review === "wrong") return i.truth;
  return null;
}

/**
 * Matching's places against the reviewed items: `matched` is each feature's capability as matching
 * left it (missing or null reads as none). Plain comparing, no agent.
 */
export function scoreMapping(
  items: MappingItem[],
  matched: Map<string, string | null>,
): MappingScore {
  const out: MappingScore = {
    total: 0,
    right: 0,
    leftOut: 0,
    invented: 0,
    misplaced: 0,
    misses: [],
  };
  for (const i of items) {
    const truth = mappingTruth(i);
    if (!truth) continue;
    const got = matched.get(i.id) ?? MAPPING_NONE;
    out.total += 1;
    if (got === truth) {
      out.right += 1;
      continue;
    }
    const kind =
      got === MAPPING_NONE ? "left-out" : truth === MAPPING_NONE ? "invented" : "misplaced";
    if (kind === "left-out") out.leftOut += 1;
    else if (kind === "invented") out.invented += 1;
    else out.misplaced += 1;
    out.misses.push({ id: i.id, feature: i.feature, truth, got, kind });
  }
  return out;
}
