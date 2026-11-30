import { z } from "zod";
import { Id, ProviderId, Timestamp } from "./common";
import { ModelTier, SwitchedTurn, TierStep } from "./model-tiers";

/**
 * The factory scorecard (§10.1, Visibility): how each builder and reviewer, by provider and
 * model, did on the work that finished in a window, so a user can pick who builds and who
 * reviews (`FactoryTuning.builderProvider`, `reviewerProvider` and their models) on evidence.
 * Computed when read from the items, their sessions and the usage ledger; nothing is stored.
 *
 * What counts: work items other than the factory's own reverts that merged in the window, or
 * failed in it because of their own work (not infrastructure). Each counts for the builder and
 * reviewer of its last attempt (a Retry starts the count afresh).
 */

/** The windows the scorecard is offered over, in days. */
export const SCORECARD_WINDOWS = [7, 30, 90] as const;

/** A scorecard window, in days. */
export const ScorecardDays = z.union([z.literal(7), z.literal(30), z.literal(90)]);
export type ScorecardDays = z.infer<typeof ScorecardDays>;

/** `GET /api/projects/:id/factory/scorecard?days=30`: the window, 30 days by default. */
export const FactoryScorecardQuery = z.object({
  days: z.coerce.number().pipe(ScorecardDays).default(30),
});
export type FactoryScorecardQuery = z.infer<typeof FactoryScorecardQuery>;

/** Who built or reviewed: a provider and its model. */
export const ScorecardAgent = z.object({
  provider: ProviderId,
  /** The model its session ran; null: the provider's default (none was reported). */
  model: z.string().min(1).nullable(),
});
export type ScorecardAgent = z.infer<typeof ScorecardAgent>;

/** One builder, reviewer or builder and reviewer pair, over the window. */
export const FactoryScorecardRow = z.object({
  /** Stable within a response: the builder's and/or reviewer's provider and model. */
  key: z.string().min(1),
  /** The builder; null in the reviewer list. */
  builder: ScorecardAgent.nullable(),
  /**
   * The reviewer; null in the builder list, and in the reviewer and pair lists for work that
   * had no agent review (a docs-only change).
   */
  reviewer: ScorecardAgent.nullable(),
  /** Work that finished in the window: `merged` + `failed`. */
  finished: z.int().nonnegative(),
  /** Merged in the window, including merges reverted since. */
  merged: z.int().nonnegative(),
  /** Failed in the window because of its own work, without a merge. */
  failed: z.int().nonnegative(),
  /** Merged without a single revise round (a failed review or check, or a revert). */
  firstPass: z.int().nonnegative(),
  /** Revise rounds over the finished work (divide by `finished` for the average). */
  reviseRounds: z.int().nonnegative(),
  /** Merges that were reverted because CI on the default branch failed after them. */
  reverted: z.int().nonnegative(),
  /** Median time from intake to merge, in milliseconds; null without a merge. */
  medianMergeMs: z.number().nonnegative().nullable(),
  /** What the finished work cost (every session of each item, all time; see `FactoryItemCost`). */
  costUsd: z.number().nonnegative(),
  /** `costUsd` per merge, failures included; null without a merge. */
  costPerMergeUsd: z.number().nonnegative().nullable(),
  /** Part of `costUsd` estimated from the price table rather than reported. */
  estimatedUsd: z.number().nonnegative(),
  /** Turns with no reported cost and no price to estimate one from. */
  unpricedTurns: z.int().nonnegative(),
  /** A provider of these sessions is a subscription login: an API-equivalent figure (§12.6). */
  apiEquivalent: z.boolean(),
  /** Merges a person spot-checked (`FactoryItem.spotCheck` decided), whenever they checked. */
  spotChecked: z.int().nonnegative().default(0),
  /** Of those, the ones where the person found a problem. */
  spotProblems: z.int().nonnegative().default(0),
});
export type FactoryScorecardRow = z.infer<typeof FactoryScorecardRow>;

/**
 * One tier or one step over the window (§15.4), read from the tier recorded on each turn
 * CodeFactory started, never inferred. Turn counts and cost are of the turns themselves; the
 * outcomes of finished work are attributed to the tier (or step) its implementation turn ran
 * on, so a project can compare what changed before and after a tier was set.
 *
 * The turns are those of the work that finished in the window (every turn of each counted
 * item, all time, as its cost is). In the tier list a turn counts under the tier it ran on when
 * it was `chosen` or `escalated`; one with no record, `unset` or `kept` ran on the role's or the
 * session's model and counts under the row with no tier (`tier: null`). An item counts under
 * the tier of its last implementation turn (no tier when it has none recorded); in the step
 * list under that turn's step.
 */
export const TierScorecardRow = z.object({
  /**
   * The tier the turns ran on (`ranOn`). In the tier list, null is the row of turns that ran on
   * the role's model (no tier set, none recorded, or kept); in the step list always null.
   */
  tier: ModelTier.nullable(),
  /** The step. Null in the tier list. */
  step: TierStep.nullable(),
  /** Turns of the finished work with this tier or step. */
  turns: z.int().nonnegative(),
  /** Of those, turns that ran once on the next tier up after the round cap. */
  escalated: z.int().nonnegative(),
  /** Of those, turns where the tier was set but the session's model stayed (no live model). */
  kept: z.int().nonnegative(),
  /** Turns where no tier was set, so they ran where they would have without tiers. */
  unset: z.int().nonnegative(),
  inputTokens: z.int().nonnegative(),
  cacheReadTokens: z.int().nonnegative(),
  /** What the turns cost (reported, else estimated from the price table). */
  costUsd: z.number().nonnegative(),
  estimatedUsd: z.number().nonnegative(),
  unpricedTurns: z.int().nonnegative(),
  /** Finished work whose implementation ran on this tier or step (as in the other rows). */
  finished: z.int().nonnegative(),
  merged: z.int().nonnegative(),
  firstPass: z.int().nonnegative(),
  reviseRounds: z.int().nonnegative(),
  /**
   * What the row's finished work cost all told (every turn of each item, whatever its tier)
   * per merge: what a merge cost when it was built on this tier. `costUsd` is split by each
   * turn's own tier instead, so the two have different bases. Null without a merge.
   */
  costPerMergeUsd: z.number().nonnegative().nullable(),
  /** Finished work that failed because of its own work. Absent from a server from before it. */
  failed: z.int().nonnegative().optional(),
  /** Merges reverted since. Absent from a server from before it. */
  reverted: z.int().nonnegative().optional(),
  /** Median time from intake to merge, in milliseconds; null without a merge. */
  medianMergeMs: z.number().nonnegative().nullable().optional(),
});
export type TierScorecardRow = z.infer<typeof TierScorecardRow>;

/** `GET /api/projects/:id/factory/scorecard`. Each list: most finished work first, then merges. */
export const FactoryScorecard = z.object({
  projectId: Id,
  days: ScorecardDays,
  /** Start of the window (`days` before the response was built). */
  since: Timestamp,
  /** Work that finished in the window, over every row of a list. */
  finished: z.int().nonnegative(),
  /** By builder: provider and model. */
  builders: z.array(FactoryScorecardRow),
  /** By reviewer: provider and model, or no agent review. */
  reviewers: z.array(FactoryScorecardRow),
  /** By builder and reviewer together. */
  pairs: z.array(FactoryScorecardRow),
  /**
   * By the tier the turns ran on (§15.4). Absent from a server from before tiers and empty
   * until a tier is set and a turn has run on it.
   */
  tiers: z.array(TierScorecardRow).optional(),
  /** By step (§15.4). Absent from a server from before tiers; empty until a turn has run. */
  steps: z.array(TierScorecardRow).optional(),
  /**
   * The turns of the finished work whose model was switched (a `contextBefore` recorded), with
   * their input read from the usage ledger, newest first: what the switch threshold is set
   * from. Absent from a server from before tiers.
   */
  switched: z.array(SwitchedTurn).optional(),
});
export type FactoryScorecard = z.infer<typeof FactoryScorecard>;
