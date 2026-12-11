import { z } from "zod";
import type { FactoryItemStage } from "./factory-api";
import type { FactoryFailureKind } from "./factory-prs";

/**
 * "Needs you" (§10.1): the one definition of factory work that waits on a person. The Factory
 * view's lane and header count and the daily digest's "Waiting on you" all use it, so they
 * agree. Work the factory finishes or recovers by itself never counts.
 */

/**
 * What a person has to do:
 * - `merge`: review and merge its pull request (escalated, or every check passed and the
 *   factory doesn't merge it);
 * - `retry`: it stopped with its pull request still open (out of review rounds, or stuck);
 * - `retry_or_dismiss`: it stopped without a pull request (not on purpose);
 * - `answer`: its agent asked a question or for an approval;
 * - `approve_spec`: its feature spec waits for a person to approve it or ask for changes
 *   (`FactoryTuning.specApproval`);
 * - `answer_interview`: its feature's questions wait for answers at Clarify (§10.1);
 * - `confirm_acceptance`: a planned feature's Accept found criteria it couldn't verify, and a
 *   person confirms them or asks for a fix (§10.1 Accept, software factory);
 * - `revise_plan`: a planned feature's builder can't build its part as planned, and a person
 *   asks for a revised plan (§10.1 Plan revisions).
 *
 * A planned feature's plan waits for approval as its spec does (`approve_spec`, labelled with its
 * part count).
 */
export const FactoryNeedKind = z.enum([
  "merge",
  "retry",
  "retry_or_dismiss",
  "answer",
  "approve_spec",
  "answer_interview",
  "confirm_acceptance",
  "revise_plan",
]);
export type FactoryNeedKind = z.infer<typeof FactoryNeedKind>;

/** How long a failure without an open pull request waits for a decision before it drops off. */
export const FACTORY_FAILED_SHOWN_MS = 24 * 60 * 60 * 1000;

/** The work item's side of the decision (`FactoryItem` and `FactoryWorkItem` both fit). */
export interface FactoryNeedItem {
  stage: FactoryItemStage;
  failureKind: FactoryFailureKind | null;
  finishedAt: string | null;
  updatedAt: string;
  /** Revise rounds so far. */
  attempts: number;
}

/** What is known around the item. */
export interface FactoryNeedContext {
  /** Epoch milliseconds. */
  now: number;
  /** The factory still holds an open pull request for it. */
  ownsOpenPr: boolean;
  /** A failure outside its code that the loop still puts back by itself. */
  recovering?: boolean;
  /**
   * It failed as a stop made on purpose (`FactoryWorkItem.stoppedOnPurpose`): without an open
   * pull request, nothing waits on a person.
   */
  stoppedOnPurpose?: boolean;
  /** Its pull request waits for a person to merge it. */
  prWaitsForYou?: boolean;
  /** Its agent waits on a person (a question or an approval). */
  agentWaiting?: boolean;
  /** Its spec waits for a person's approval (`SpecApproval` pending). */
  specPending?: boolean;
  /** Its feature's questions waiting at Clarify (`FactoryItem.interview` open); 0 or absent: none. */
  interviewOpen?: number;
  /** Accept's criteria waiting for a person to confirm them; 0 or absent: none. */
  acceptWaiting?: number;
  /** The part a planned feature's builder can't build as planned, waiting for a revision. */
  planBlocked?: string | null;
}

const LIVE: ReadonlySet<FactoryItemStage> = new Set([
  "candidate",
  "backlog",
  "building",
  "verifying",
  "watching",
]);

/** What a person has to do for the item now, or null when nothing waits on them. */
export function factoryNeed(
  item: FactoryNeedItem,
  ctx: FactoryNeedContext,
): FactoryNeedKind | null {
  if (item.stage === "escalated") return "merge";
  if (item.stage === "failed") {
    if (ctx.recovering) return null;
    if (ctx.ownsOpenPr) return "retry";
    // The PM's call (or yours), such as waiting on other work: only a Retry runs it again.
    if (ctx.stoppedOnPurpose) return null;
    const at = Date.parse(item.finishedAt ?? item.updatedAt);
    return ctx.now - at < FACTORY_FAILED_SHOWN_MS ? "retry_or_dismiss" : null;
  }
  if (!LIVE.has(item.stage)) return null;
  if (ctx.agentWaiting) return "answer";
  if (ctx.interviewOpen) return "answer_interview";
  if (ctx.acceptWaiting) return "confirm_acceptance";
  if (ctx.planBlocked) return "revise_plan";
  if (ctx.specPending) return "approve_spec";
  if (ctx.prWaitsForYou) return "merge";
  return null;
}

/** The need in a few words, e.g. "Review and merge PR #12" or "Retry: stopped after 3 review rounds". */
export function factoryNeedLabel(
  kind: FactoryNeedKind,
  item: Pick<FactoryNeedItem, "attempts"> & {
    prNumber: number | null;
    /** Its open interview questions, for `answer_interview`. */
    questions?: number;
    /** Its plan's parts, for `approve_spec` (a plan is approved with its spec). */
    parts?: number;
    /** Accept's criteria waiting for a person, for `confirm_acceptance`. */
    criteria?: number;
    /** The blocked part, for `revise_plan`. */
    part?: string | null;
  },
): string {
  const pr = item.prNumber ? `PR #${item.prNumber}` : "its pull request";
  switch (kind) {
    case "merge":
      return `Review and merge ${pr}`;
    case "retry":
      return item.attempts > 0
        ? `Retry: stopped after ${item.attempts} review round${item.attempts === 1 ? "" : "s"}`
        : `Retry: stopped with ${pr} open`;
    case "retry_or_dismiss":
      return "Retry or dismiss: stopped without a pull request";
    case "answer":
      return "Answer the agent's question";
    case "approve_spec":
      return item.parts ? `Approve the plan (${item.parts} parts)` : "Approve the spec";
    case "answer_interview": {
      const n = item.questions ?? 0;
      return n > 0 ? `Answer ${n} question${n === 1 ? "" : "s"}` : "Answer the questions";
    }
    case "revise_plan":
      return `Revise the plan: ${item.part ?? "a part"} can't be built as planned`;
    case "confirm_acceptance": {
      const n = item.criteria ?? 0;
      return n > 0 ? `Confirm ${n} criteri${n === 1 ? "on" : "a"}` : "Confirm the criteria";
    }
  }
}
