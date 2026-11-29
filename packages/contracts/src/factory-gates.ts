import { z } from "zod";
import { Id, Timestamp } from "./common";
import { PipelineStep } from "./factory-pipeline";
import { GateKind } from "./project-config";

/**
 * Gates on a factory item's pull request (§10.1, Gates on the pull request): the results of the
 * project's `pr` gates per head, what the diff rules found in the pull request's own lines, and
 * the findings a person allowed.
 */

/** Longest end of a gate's output kept with its result. */
export const GATE_OUTPUT_TAIL_MAX = 2_000;
/** Most gate results kept on an item (the current head's, and the head's before it). */
export const GATE_RESULTS_MAX = 60;
/** Most findings kept from one read of the diff rules. */
export const DIFF_FINDINGS_MAX = 100;
/** Longest line text kept with a finding. */
export const DIFF_FINDING_TEXT_MAX = 300;
/** Longest reason a person gives for an allowance. */
export const ALLOWANCE_REASON_MAX = 500;

/** How a gate ended on a head. Only runs that finished are recorded. */
export const GateResultStatus = z.enum(["passed", "failed", "timed_out"]);
export type GateResultStatus = z.infer<typeof GateResultStatus>;

/**
 * Where a result comes from: a `pr` gate of the project's checks, or the factory's audit command
 * (`FactoryTuning.auditCommand`), which is read as a `security` gate.
 */
export const GateSource = z.enum(["pr", "audit"]);
export type GateSource = z.infer<typeof GateSource>;

/** One gate's result on one head of the pull request. */
export const GateResult = z.object({
  /** The gate's command: what identifies it among a head's results. */
  command: z.string().min(1),
  /** What views call it (`ProjectCheck.name`); absent: its command. */
  name: z.string().max(80).optional(),
  kind: GateKind.default("other"),
  source: GateSource.default("pr"),
  /** The head commit it ran on. */
  head: z.string().min(1),
  status: GateResultStatus,
  /** Null when it was killed (timed out). */
  exitCode: z.int().nullable(),
  durationMs: z.int().nonnegative().optional(),
  /** The end of its combined output. */
  outputTail: z.string().max(GATE_OUTPUT_TAIL_MAX).optional(),
  /** It fails on the default branch too (the default-branch guard), so it fails nothing here. */
  onBase: z.boolean().optional(),
  /**
   * The head it actually ran on, when this head only merged the default branch in and the result
   * was carried over from the head before it.
   */
  carriedFrom: z.string().min(1).optional(),
  at: Timestamp,
});
export type GateResult = z.infer<typeof GateResult>;

/** Whether a result stands in the way of the merge: it failed, and not on the default branch too. */
export function gateFails(result: Pick<GateResult, "status" | "onBase">): boolean {
  return result.status !== "passed" && !result.onBase;
}

/**
 * The diff rules:
 * - `suppression`: an added lint or type-check suppression;
 * - `tests_off`: a test skipped, focused or marked to do, or a test file deleted;
 * - `gate_config`: a change to a lint, TypeScript or test-runner config file;
 * - `placeholder`: an added "not implemented" outside tests.
 */
export const DiffRule = z.enum(["suppression", "tests_off", "gate_config", "placeholder"]);
export type DiffRule = z.infer<typeof DiffRule>;

/** One thing a diff rule found in the pull request's own lines. */
export const DiffRuleFinding = z.object({
  /** What identifies this exact finding (`diffFindingKey`); an allowance names it. */
  key: z.string().min(1).max(200),
  rule: DiffRule,
  path: z.string().min(1),
  /** Its line in the file at the head; null for a finding about the whole file. */
  line: z.int().positive().nullable(),
  /** The line as added, trimmed; for a whole-file finding, what happened to the file. */
  text: z.string().max(DIFF_FINDING_TEXT_MAX),
});
export type DiffRuleFinding = z.infer<typeof DiffRuleFinding>;

/** What the diff rules found on one head of the pull request. */
export const DiffRulesResult = z.object({
  head: z.string().min(1),
  findings: z.array(DiffRuleFinding).max(DIFF_FINDINGS_MAX),
  /** Files GitHub sent no patch for (binary, very large): the rules couldn't read them. */
  unchecked: z.array(z.string()).default([]),
  /** GitHub cut the file list short, or there were more findings than are kept. */
  partial: z.boolean().default(false),
  /**
   * The head is a revert that is exactly the reverse of the merge it reverts, so the rules
   * weren't run on it: every line it adds was reviewed before.
   */
  exactRevert: z.boolean().optional(),
  at: Timestamp,
});
export type DiffRulesResult = z.infer<typeof DiffRulesResult>;

/**
 * A person's allowance of one finding. It covers that exact finding (`key`: its rule, file and
 * line text); a new or changed finding needs its own. Only a person records one.
 */
export const GateAllowance = z.object({
  key: z.string().min(1).max(200),
  rule: DiffRule,
  path: z.string().min(1),
  text: z.string().max(DIFF_FINDING_TEXT_MAX),
  by: z.literal("user"),
  reason: z.string().trim().min(1).max(ALLOWANCE_REASON_MAX),
  at: Timestamp,
});
export type GateAllowance = z.infer<typeof GateAllowance>;

/** The findings no allowance covers. */
export function unallowedFindings(
  findings: readonly DiffRuleFinding[],
  allowances: readonly Pick<GateAllowance, "key">[],
): DiffRuleFinding[] {
  const allowed = new Set(allowances.map((a) => a.key));
  return findings.filter((f) => !allowed.has(f.key));
}

/**
 * `POST /api/projects/:id/factory/items/:itemId/allowances`: a person allows one finding of the
 * item's pull request, saying why.
 */
export const FactoryAllowFindingRequest = z.object({
  key: z.string().min(1).max(200),
  reason: z.string().trim().min(1).max(ALLOWANCE_REASON_MAX),
});
export type FactoryAllowFindingRequest = z.infer<typeof FactoryAllowFindingRequest>;

/**
 * What the gate rail needs beyond the item itself (`FactoryItemResponse.rail`): the step the
 * status reports, the session working on it now, and whether its merge waits for a person.
 */
export const FactoryItemRail = z.object({
  step: PipelineStep,
  activeSessionId: Id.nullable(),
  mergeWaitsOnPerson: z.boolean(),
});
export type FactoryItemRail = z.infer<typeof FactoryItemRail>;
