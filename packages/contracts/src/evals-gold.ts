import { z } from "zod";
import { Timestamp } from "./common";

/**
 * Ground truth: a small set of the old app's rules where the person decided the right verdict
 * themselves, so the compare can be scored against it, not only audited by a second agent. They
 * pick a few capabilities (a mix of mostly built, in between and mostly missing in the new app),
 * an agent drafts a verdict for each rule of about ten of their features with the file and line on
 * each side, and they mark each draft right or wrong, fixing the verdict where it is wrong. Every
 * run of the evals then lines the compare's verdicts up against theirs, with no agent call.
 */

const Text = (max: number) => z.string().trim().max(max);

export const GOLD_VERDICTS = ["matches", "different", "missing", "replaced", "only-new"] as const;
export const GoldVerdict = z.enum(GOLD_VERDICTS);
export type GoldVerdict = z.infer<typeof GoldVerdict>;

/** About this many features are drafted, spread over the capabilities picked. */
export const GOLD_FEATURES = 10;
/** Rules of one feature drafted, at most. */
export const GOLD_RULES_PER_FEATURE = 5;

export const GoldItem = z.object({
  /** The capability and the rule: stable, so a redraft keeps the person's review. */
  id: Text(200).min(1),
  capabilityId: Text(200).min(1),
  capability: Text(300).default(""),
  feature: Text(300).default(""),
  ruleId: Text(60).nullable().default(null),
  /** The rule, in the old app's words. */
  subject: Text(1_000).min(1),
  /** The agent's draft; null when it couldn't settle it from the code. */
  draft: GoldVerdict.nullable().default(null),
  oldAt: Text(500).nullable().default(null),
  newAt: Text(500).nullable().default(null),
  why: Text(600).default(""),
  /** The person's review of the draft; only reviewed items count. */
  review: z.enum(["right", "wrong"]).nullable().default(null),
  /** Where the draft is wrong: the right verdict, and the right files when they differ. */
  truth: GoldVerdict.nullable().default(null),
  truthOldAt: Text(500).nullable().default(null),
  truthNewAt: Text(500).nullable().default(null),
  note: Text(1_000).default(""),
  reviewedAt: Timestamp.nullable().default(null),
});
export type GoldItem = z.infer<typeof GoldItem>;

export const GoldSet = z.object({
  capabilityIds: z.array(Text(200)).max(10).default([]),
  status: z.enum(["drafting", "ready", "failed"]),
  /** Where a draft is, in words. */
  step: Text(300).default(""),
  error: Text(1_000).nullable().default(null),
  draftedAt: Timestamp.nullable().default(null),
  /** Code Factory's version and commit when it was drafted. */
  version: Text(60).default(""),
  commit: Text(60).nullable().default(null),
  items: z.array(GoldItem).max(500).default([]),
});
export type GoldSet = z.infer<typeof GoldSet>;

/** A capability to pick from, with how far the new app has it. */
export const GoldCandidate = z.object({
  capabilityId: Text(200).min(1),
  name: Text(300).min(1),
  area: Text(300).default(""),
  built: z.enum(["built", "partial", "missing"]),
  features: z.int().min(0),
  rules: z.int().min(0),
  /** One of the suggested mix: the most rules of each of built, in between and missing. */
  suggested: z.boolean().default(false),
});
export type GoldCandidate = z.infer<typeof GoldCandidate>;

/** How the compare did against the ground truth in one run. */
export const GoldScore = z.object({
  /** Reviewed items scored. */
  total: z.int().min(0),
  right: z.int().min(0),
  /** Each truth against what the compare said; `got` null when it said nothing of the rule. */
  confusion: z
    .array(z.object({ truth: GoldVerdict, got: GoldVerdict.nullable(), n: z.int().min(1) }))
    .max(40)
    .default([]),
  /** The ones it got wrong. */
  misses: z
    .array(
      z.object({
        id: Text(200),
        subject: Text(1_000),
        capability: Text(300).default(""),
        truth: GoldVerdict,
        got: GoldVerdict.nullable(),
      }),
    )
    .max(500)
    .default([]),
});
export type GoldScore = z.infer<typeof GoldScore>;

/** Draft a ground truth for these capabilities; replaces the drafts, keeps reviews of the same rules. */
export const DraftGoldRequest = z.object({
  capabilityIds: z.array(Text(200).min(1)).min(1).max(6),
});
export type DraftGoldRequest = z.infer<typeof DraftGoldRequest>;

/** Review one drafted item. `review` null clears it; with "wrong", `truth` is the right verdict. */
export const ReviewGoldRequest = z.object({
  itemId: Text(200).min(1),
  review: z.enum(["right", "wrong"]).nullable(),
  truth: GoldVerdict.nullable().default(null),
  truthOldAt: Text(500).nullable().default(null),
  truthNewAt: Text(500).nullable().default(null),
  note: Text(1_000).default(""),
});
export type ReviewGoldRequest = z.infer<typeof ReviewGoldRequest>;

/**
 * Load verdicts an agent drafted elsewhere (from the person's own notes, say) as unreviewed drafts.
 * Each keeps any review the person already gave the same rule; an item without an id gets one
 * from its capability and rule, as a draft made here would.
 */
export const ImportGoldRequest = z.object({
  items: z
    .array(
      GoldItem.pick({
        capabilityId: true,
        capability: true,
        feature: true,
        ruleId: true,
        subject: true,
        draft: true,
        oldAt: true,
        newAt: true,
        why: true,
      }).extend({ id: Text(200).min(1).optional() }),
    )
    .min(1)
    .max(500),
});
export type ImportGoldRequest = z.infer<typeof ImportGoldRequest>;

/** The id an imported item gets when it brings none: its capability and its rule (or subject). */
export const goldItemId = (i: { capabilityId: string; ruleId: string | null; subject: string }) =>
  `${i.capabilityId}|${i.ruleId ?? i.subject}`.slice(0, 200);

/** The verdict the person stands behind, or null while it isn't reviewed (or is wrong with none). */
export function goldTruth(i: GoldItem): GoldVerdict | null {
  if (i.review === "right") return i.draft;
  if (i.review === "wrong") return i.truth;
  return null;
}

/** The compare's verdicts against the reviewed items, by item id. Plain matching, no agent. */
export function scoreGold(items: GoldItem[], got: Map<string, GoldVerdict | null>): GoldScore {
  const cells = new Map<string, { truth: GoldVerdict; got: GoldVerdict | null; n: number }>();
  const misses: GoldScore["misses"] = [];
  let total = 0;
  let right = 0;
  for (const i of items) {
    const truth = goldTruth(i);
    if (!truth) continue;
    const said = got.get(i.id) ?? null;
    total += 1;
    if (said === truth) right += 1;
    else misses.push({ id: i.id, subject: i.subject, capability: i.capability, truth, got: said });
    const key = `${truth}|${said}`;
    const cell = cells.get(key) ?? { truth, got: said, n: 0 };
    cell.n += 1;
    cells.set(key, cell);
  }
  return {
    total,
    right,
    confusion: [...cells.values()].sort((a, b) => b.n - a.n),
    misses,
  };
}
