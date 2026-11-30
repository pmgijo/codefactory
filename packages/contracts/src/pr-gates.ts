import { z } from "zod";
import { Id, Timestamp } from "./common";
import {
  ALLOWANCE_REASON_MAX,
  DiffRulesResult,
  FactoryAllowFindingRequest,
  GATE_RESULTS_MAX,
  GateAllowance,
  GateResult,
} from "./factory-gates";

/**
 * Gates on a session's pull request, outside the factory (§9 Gates on a session's pull
 * request): the same `pr` gates, diff rules and allowances a factory item keeps on itself, kept
 * in a record of their own. The record belongs to the pull request, not to a session, so a
 * session that takes the work over (a handoff) reads the same results.
 */

/** How many times in a row failing gates or findings are sent back to the session. */
export const PR_GATE_REVISES_MAX = 3;

/** Build a record's id: the pull request's id (`githubPrId`), `<projectId>:<number>`. */
export function prGateRecordId(projectId: string, number: number): string {
  return `${projectId}:${number}`;
}

/** What CodeFactory last sent back to the session about the pull request's gates. */
export const PrGateRevise = z.object({
  /** The head whose failures were sent: each head is sent back once. */
  head: z.string().min(1),
  /** The session it went to. */
  sessionId: Id,
  at: Timestamp,
});
export type PrGateRevise = z.infer<typeof PrGateRevise>;

/** The review CodeFactory started by itself for a pull request, and the head it covers. */
export const PrGateReview = z.object({
  /** The review session. */
  sessionId: Id,
  /** The pull request's head when it started. */
  head: z.string().min(1),
  at: Timestamp,
});
export type PrGateReview = z.infer<typeof PrGateReview>;

/**
 * Why a merge needed an allowance: `red` (a gate of the head's own fails, or a finding isn't
 * allowed) or `unfinished` (the gates hadn't finished: waiting for a turn or for commits to be
 * pushed, or still running).
 */
export const GateMergeReason = z.enum(["red", "unfinished"]);
export type GateMergeReason = z.infer<typeof GateMergeReason>;

/**
 * A person's choice to merge the pull request's head in CodeFactory while its gates were red or
 * hadn't finished (§9, `MergePrRequest.allowRedGates`). It covers that head only, and is
 * recorded before GitHub is asked: if GitHub then refuses, it stays. Only a person records one.
 */
export const GateMergeAllowance = z.object({
  /** The head it covers: a new head needs its own. */
  head: z.string().min(1),
  why: GateMergeReason,
  /** What was red or unfinished, in a line (the gates' standing at that moment). */
  detail: z.string().max(1_000).nullable().default(null),
  by: z.literal("user"),
  reason: z.string().trim().min(1).max(ALLOWANCE_REASON_MAX),
  at: Timestamp,
});
export type GateMergeAllowance = z.infer<typeof GateMergeAllowance>;

/** The gates of one pull request: results per head, the diff rules' findings and allowances. */
export const PrGateRecord = z.object({
  /** `prGateRecordId(projectId, number)`. */
  id: z.string().min(1),
  /** The project, which stands for its repository as it does for `github_prs`. */
  projectId: Id,
  /** The pull request's number. */
  number: z.int().positive(),
  /** Results of the `pr` gates, for the current head and the one before it. */
  gates: z.array(GateResult).max(GATE_RESULTS_MAX).default([]),
  /** What the diff rules found on the head they last read; null before the first read. */
  diffRules: DiffRulesResult.nullable().default(null),
  /** Findings a person allowed. Only a person records one. */
  allowances: z.array(GateAllowance).default([]),
  /** Merges a person allowed while the gates were red or unfinished, newest last. */
  mergeAllowances: z.array(GateMergeAllowance).max(GATE_RESULTS_MAX).default([]),
  /** The last head whose failures went back to the session; null when none did. */
  revised: PrGateRevise.nullable().default(null),
  /**
   * Heads in a row that were sent back. At `PR_GATE_REVISES_MAX` nothing more is sent and the
   * person hears instead. A head with nothing failing starts the count again.
   */
  revises: z.int().nonnegative().default(0),
  /**
   * The review CodeFactory started by itself for this pull request (§9 Reviewing a session):
   * one per pull request, started again only when its head moved while it ran. Null: none yet.
   */
  review: PrGateReview.nullable().default(null),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type PrGateRecord = z.infer<typeof PrGateRecord>;

/**
 * Where a pull request's gates stand on its head:
 * - `off`: the session's work is ungated (its checks are switched off, or the project isn't one
 *   whose sessions are gated), so nothing ran;
 * - `waiting`: something has to happen first (`detail` says what: a turn to end, commits to be
 *   pushed, GitHub to be read);
 * - `running`: a gate is running now (`detail` names it);
 * - `passed`: every gate passed on the head, or fails on the default branch too, and every
 *   finding of the diff rules is allowed;
 * - `failed`: a gate of the head's own fails, or a finding is not allowed.
 */
export const PrGateState = z.enum(["off", "waiting", "running", "passed", "failed"]);
export type PrGateState = z.infer<typeof PrGateState>;

/** Where the gates stand now, with what a person needs to read beside it. */
export const PrGateStanding = z.object({
  state: PrGateState,
  /** The head it is about; null when the pull request's head isn't known. */
  head: z.string().nullable(),
  /** One line saying why, or what it waits for; null when the state says it all. */
  detail: z.string().nullable(),
});
export type PrGateStanding = z.infer<typeof PrGateStanding>;

/** `GET /api/prs/:id/gates`: the record (null before anything was recorded) and its standing. */
export const PrGatesResponse = z.object({
  record: PrGateRecord.nullable(),
  standing: PrGateStanding,
});
export type PrGatesResponse = z.infer<typeof PrGatesResponse>;

/**
 * `POST /api/prs/:id/gates/allowances`: a person allows one finding of the pull request, saying
 * why. The same shape as the factory's; no agent tool reaches the route.
 */
export const PrAllowFindingRequest = FactoryAllowFindingRequest;
export type PrAllowFindingRequest = z.infer<typeof PrAllowFindingRequest>;

/** Payload of the record's persisted event (projected into `pr_gates`): the whole record. */
export const PR_GATE_EVENT_PAYLOADS = {
  "pr_gates.updated": z.object({ record: PrGateRecord }),
} as const;
