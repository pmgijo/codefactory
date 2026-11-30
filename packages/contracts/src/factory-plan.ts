import { z } from "zod";
import { Timestamp } from "./common";
import type { PlanStanding } from "./factory-flows";
import { type FactoryMechanical, isMechanical } from "./factory-mechanical";

/**
 * Planned features (§10.1 Plan, Parts and Accept). A feature too large to build and review in one
 * go is split by its analyst into ordered parts. They are built one after another on one branch,
 * each checked by its gates and reviewed before the next starts, and merged as one pull request
 * after Accept: the reviewer's last verdict, one per criterion of the feature.
 *
 * The plan is validated by code (`validatePlan`), Accept's verdict too (`checkAcceptance`); both
 * are pure. Progress is stored on the item, never only in a conversation, so a fresh builder can
 * resume at the current part.
 */

/** Fewest parts a plan may have: one part is an ordinary feature. */
export const PLAN_PARTS_MIN = 2;
/** Most parts a plan may have: more should be two features. */
export const PLAN_PARTS_MAX = 8;
/** Rounds of fix parts Accept may add before the feature stops for a person. */
export const ACCEPT_FIX_ROUNDS_MAX = 2;

/** A criterion's stable id: C1, C2, … by its position among the feature's criteria. */
export function criterionId(index: number): string {
  return `C${index + 1}`;
}

/** The ids of a feature's criteria, in order. */
export function criterionIds(criteria: readonly string[]): string[] {
  return criteria.map((_, i) => criterionId(i));
}

/** How one criterion a part owns is shown to hold. */
export const PlanProof = z.object({
  criterion: z.string().trim().min(1).max(10).describe("The criterion's id: C1, C2, …"),
  how: z
    .string()
    .trim()
    .min(1)
    .max(1_000)
    .describe("The test or command that shows it holds, and what it shows"),
});
export type PlanProof = z.infer<typeof PlanProof>;

/** One part as the analyst proposes it (`factory_submit_plan`). */
export const PlanPartSubmission = z.object({
  title: z.string().trim().min(3).max(200),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(2_000)
    .describe("What this part delivers, in a few sentences"),
  criteria: z
    .array(z.string().trim().min(1).max(10))
    .max(20)
    .describe("The ids of the criteria this part owns (C1, C2, …)"),
  proof: z.array(PlanProof).max(20).describe("For each criterion it owns, how it is shown to hold"),
  expectedFiles: z
    .array(z.string().trim().min(1).max(500))
    .max(50)
    .default([])
    .describe("Where the change is expected to land: a hint for the reviewer, not enforced"),
});
export type PlanPartSubmission = z.infer<typeof PlanPartSubmission>;
export type PlanPartSubmissionInit = z.input<typeof PlanPartSubmission>;

/** `factory_submit_plan`: the analyst's ordered parts, least certain first. */
export const FactoryPlanSubmission = z.object({
  parts: z
    .array(PlanPartSubmission)
    .max(20)
    .describe(
      `${PLAN_PARTS_MIN} to ${PLAN_PARTS_MAX} parts in build order; each builds on the ones before it`,
    ),
});
export type FactoryPlanSubmission = z.infer<typeof FactoryPlanSubmission>;
export type FactoryPlanSubmissionInit = z.input<typeof FactoryPlanSubmission>;

/**
 * What code refuses in a plan, as lines for the analyst (empty: valid). `criteria` are the
 * feature's criteria; parts refer to them by id. Every criterion must be owned by a part, every
 * part must own one, each owned criterion needs its proof, and there are 2 to 8 parts.
 */
export function validatePlan(plan: FactoryPlanSubmission, criteria: readonly string[]): string[] {
  const problems: string[] = [];
  const ids = new Set(criterionIds(criteria));
  const n = plan.parts.length;
  if (n < PLAN_PARTS_MIN) {
    problems.push(
      `A plan has at least ${PLAN_PARTS_MIN} parts (this one has ${n}): one part is an ordinary feature, so decide \`implement\` instead.`,
    );
  }
  if (n > PLAN_PARTS_MAX) {
    problems.push(
      `A plan has at most ${PLAN_PARTS_MAX} parts (this one has ${n}): more should be two features.`,
    );
  }
  const owned = new Set<string>();
  plan.parts.forEach((part, i) => {
    const label = `Part ${i + 1} ("${part.title}")`;
    if (part.criteria.length === 0) {
      problems.push(`${label} owns no criterion: nothing could check it.`);
    }
    for (const id of part.criteria) {
      if (!ids.has(id)) problems.push(`${label} names \`${id}\`, which isn't a criterion.`);
      else owned.add(id);
    }
    const proven = new Set(part.proof.map((p) => p.criterion));
    for (const id of part.criteria) {
      if (ids.has(id) && !proven.has(id)) problems.push(`${label} gives no proof for \`${id}\`.`);
    }
    for (const p of part.proof) {
      if (!part.criteria.includes(p.criterion)) {
        problems.push(`${label} proves \`${p.criterion}\`, which it doesn't own.`);
      }
    }
  });
  for (const id of ids) {
    if (!owned.has(id)) problems.push(`No part owns \`${id}\`: it would never be built.`);
  }
  if (ids.size === 0) problems.push("The feature has no criteria to plan against.");
  return problems;
}

/**
 * A part's state: `next` (not started), `building` (its builder is on it), `review` (pushed: its
 * gates and review run), `approved` (its review approved it on `approvedHead`).
 */
export const PlanPartState = z.enum(["next", "building", "review", "approved"]);
export type PlanPartState = z.infer<typeof PlanPartState>;

/** One part as the item keeps it. */
export const PlanPart = PlanPartSubmission.extend({
  /** P1, P2, …; fix parts continue the numbering. */
  id: z.string().min(1).max(10),
  /** `planned` by the analyst, or `fix`: added by Accept for criteria not met. */
  kind: z.enum(["planned", "fix"]).default("planned"),
  state: PlanPartState.default("next"),
  /** The head it started from: the previous part's approved head; null for the first part. */
  baseHead: z.string().nullable().default(null),
  /**
   * The pull request's own change at `baseHead` (`diffKey`, kept by an update from the default
   * branch): while the PR still has it, nothing of this part was pushed. Null when unknown.
   */
  baseDiff: z.string().nullable().default(null),
  /** When its builder was sent it; null until the loop sends it (after a free agent). */
  sentAt: Timestamp.nullable().default(null),
  /** Times it was sent: a builder that ends without pushing gets it again, up to a limit. */
  sends: z.int().nonnegative().default(0),
  /** Revise rounds it used (§8.6: 2 per part). */
  rounds: z.int().nonnegative().default(0),
  /** The head its review approved; null until then. */
  approvedHead: z.string().nullable().default(null),
  approvedAt: Timestamp.nullable().default(null),
});
export type PlanPart = z.infer<typeof PlanPart>;

/** A criterion of the feature, with its id. */
export const PlanCriterion = z.object({ id: z.string().min(1), text: z.string() });
export type PlanCriterion = z.infer<typeof PlanCriterion>;

/** Accept's verdict on one criterion of the feature. */
export const AcceptVerdict = z.enum(["met", "not_met", "unverifiable"]);
export type AcceptVerdict = z.infer<typeof AcceptVerdict>;

/** One criterion's verdict, as the reviewer submits it. */
export const AcceptCriterion = z.object({
  id: z.string().trim().min(1).max(10).describe("The criterion's id: C1, C2, …"),
  verdict: AcceptVerdict,
  evidence: z
    .string()
    .trim()
    .min(1)
    .max(4_000)
    .describe("A command and its output, or a file and line, that shows the verdict"),
});
export type AcceptCriterion = z.infer<typeof AcceptCriterion>;

/** `factory_submit_acceptance`: the reviewer's last verdict, one per criterion of the feature. */
export const FactoryAcceptanceSubmission = z.object({
  summary: z.string().trim().min(1).max(4_000).describe("The whole change against the feature"),
  criteria: z.array(AcceptCriterion).max(40),
});
export type FactoryAcceptanceSubmission = z.infer<typeof FactoryAcceptanceSubmission>;

/** What code refuses in Accept's verdict (empty: complete): a criterion left out, or unknown. */
export function checkAcceptance(
  sub: FactoryAcceptanceSubmission,
  criteria: readonly PlanCriterion[],
): string[] {
  const problems: string[] = [];
  const known = new Set(criteria.map((c) => c.id));
  const seen = new Set<string>();
  for (const c of sub.criteria) {
    if (!known.has(c.id)) problems.push(`\`${c.id}\` isn't a criterion of this feature.`);
    else if (seen.has(c.id)) problems.push(`\`${c.id}\` has more than one verdict.`);
    seen.add(c.id);
  }
  for (const c of criteria) {
    if (!seen.has(c.id)) problems.push(`\`${c.id}\` has no verdict: "${c.text}".`);
  }
  return problems;
}

/** A criterion's verdict as kept, with a person's confirmation of an unverifiable one. */
export const AcceptRecord = AcceptCriterion.extend({
  /** A person confirmed an unverifiable criterion (software factory). */
  confirmedAt: Timestamp.nullable().default(null),
});
export type AcceptRecord = z.infer<typeof AcceptRecord>;

/**
 * Accept: `asked` (the reviewer was asked; `askedAt` null while it waits for an agent), `waiting`
 * (an unverifiable criterion waits for a person, software factory), `passed` (every criterion
 * met or confirmed), `flagged` (passed with unverifiable criteria flagged, dark factory).
 */
export const FactoryAccept = z.object({
  state: z.enum(["asked", "waiting", "passed", "flagged"]),
  askedAt: Timestamp.nullable().default(null),
  /** The head the reviewer was asked about. */
  head: z.string().nullable().default(null),
  submittedAt: Timestamp.nullable().default(null),
  summary: z.string().nullable().default(null),
  criteria: z.array(AcceptRecord).default([]),
});
export type FactoryAccept = z.infer<typeof FactoryAccept>;

/**
 * Where a planned feature is: `proposed` (the plan waits for a person's approval, or for the
 * project's planned feature in flight to finish), `building` (its parts are built in order),
 * `accept` (every part approved: Accept runs), `done` (Accept passed: the merge checks of the
 * whole pull request decide, as for any item).
 */
export const PlanPhase = z.enum(["proposed", "building", "accept", "done"]);
export type PlanPhase = z.infer<typeof PlanPhase>;

/** A feature's plan as the item keeps it (`FactoryItem.plan`). */
export const FactoryPlan = z.object({
  phase: PlanPhase.default("proposed"),
  submittedAt: Timestamp,
  /** The feature's criteria with their ids, as the plan was made against them. */
  criteria: z.array(PlanCriterion).default([]),
  parts: z.array(PlanPart).default([]),
  /** The part being built or reviewed; null before the first starts. */
  current: z.int().nonnegative().nullable().default(null),
  /** Rounds of fix parts Accept added (at most `ACCEPT_FIX_ROUNDS_MAX`). */
  fixRounds: z.int().nonnegative().default(0),
  accept: FactoryAccept.nullable().default(null),
  /** When the draft pull request was marked ready, after Accept; null until then. */
  readyAt: Timestamp.nullable().default(null),
});
export type FactoryPlan = z.infer<typeof FactoryPlan>;
export type FactoryPlanInit = z.input<typeof FactoryPlan>;

/** The stored plan for a validated submission against `criteria`. */
export function storedPlan(
  sub: FactoryPlanSubmission,
  criteria: readonly string[],
  at: string,
): FactoryPlan {
  return FactoryPlan.parse({
    phase: "proposed",
    submittedAt: at,
    criteria: criteria.map((text, i) => ({ id: criterionId(i), text })),
    parts: sub.parts.map((p, i) => ({ ...p, id: `P${i + 1}` })),
  });
}

/** The part being built or reviewed, or null. */
export function currentPart(plan: FactoryPlan | null | undefined): PlanPart | null {
  if (!plan || plan.current === null) return null;
  return plan.parts[plan.current] ?? null;
}

/** Whether the item's plan holds it at Plan: building, with its plan not yet started. */
export function planHeld(item: { stage: string; plan?: FactoryPlan | null }): boolean {
  return item.stage === "building" && item.plan?.phase === "proposed";
}

/** Whether the item is a planned feature still being built in parts (Accept not yet passed). */
export function planInProgress(item: { plan?: FactoryPlan | null }): boolean {
  const phase = item.plan?.phase;
  return phase === "building" || phase === "accept";
}

/**
 * How many times an ordinary item's allowance a planned feature gets (§8.6): one per part,
 * fix parts included. 1 for any other item.
 */
export function planAllowance(item: { plan?: FactoryPlan | null }): number {
  return Math.max(1, item.plan?.parts.length ?? 0);
}

/** "P3 of 5 · review", where the build is; null for an item without a started plan. */
export function partLabel(plan: FactoryPlan | null | undefined): string | null {
  if (!plan) return null;
  if (plan.phase === "proposed") return `Plan · ${plan.parts.length} parts`;
  if (plan.phase === "accept") return "Accept";
  if (plan.phase === "done") return `${plan.parts.length} parts accepted`;
  const part = currentPart(plan);
  if (!part) return null;
  const what =
    part.state === "review" ? "review" : part.state === "approved" ? "approved" : "build";
  return `Part ${(plan.current ?? 0) + 1} of ${plan.parts.length} · ${what}`;
}

/** Where a stopped planned feature stopped: "Stopped at P3: <reason>", or null. */
export function planStopLine(item: {
  plan?: FactoryPlan | null;
  reason: string | null;
}): string | null {
  const plan = item.plan;
  if (!plan || plan.phase === "proposed" || plan.phase === "done") return null;
  const where = plan.phase === "accept" ? "Accept" : (currentPart(plan)?.id ?? null);
  if (!where) return null;
  const resume = plan.phase === "accept" ? "Accept" : where;
  return `Stopped at ${where}${item.reason ? `: ${item.reason}` : ""}. Retry resumes at ${resume}.`;
}

/** The part that owns criterion `id` last (a fix part takes it over), or null. */
export function criterionOwner(plan: FactoryPlan, id: string): PlanPart | null {
  return [...plan.parts].reverse().find((p) => p.criteria.includes(id)) ?? null;
}

/**
 * A person's decision on Accept's unverifiable criteria (`POST .../acceptance`): `confirm` the
 * ones named (all of them when none are), or ask for a `fix` part for them.
 */
export const FactoryAcceptanceDecisionRequest = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("confirm"), criteria: z.array(z.string()).max(40).optional() }),
  z.object({
    decision: z.literal("fix"),
    criteria: z.array(z.string()).max(40).optional(),
    /** What the fix part must do, for the builder. */
    note: z.string().trim().min(1).max(4_000),
  }),
]);
export type FactoryAcceptanceDecisionRequest = z.infer<typeof FactoryAcceptanceDecisionRequest>;

/** Accept's criteria that wait for a person (unverifiable, not yet confirmed). */
export function unconfirmedCriteria(accept: FactoryAccept | null | undefined): AcceptRecord[] {
  if (!accept) return [];
  return accept.criteria.filter((c) => c.verdict === "unverifiable" && !c.confirmedAt);
}

const ONE_GO = "Built in one go";

/**
 * Where a feature's Plan and Accept stand, for the gate rail: Skipped for a feature built in one
 * go or marked mechanical, otherwise the plan's phase; null for other work and before the analysis.
 */
export function planStanding(item: {
  type: string | null;
  mechanical?: FactoryMechanical | null;
  investigation?: { outcome: string } | null;
  specApproval?: { state: string } | null;
  plan?: FactoryPlan | null;
}): PlanStanding | null {
  if (item.type !== "feature") return null;
  if (isMechanical(item)) {
    return {
      plan: { state: "skipped", detail: "Mechanical: no plan" },
      accept: { state: "skipped", detail: ONE_GO },
      part: null,
    };
  }
  const outcome = item.investigation?.outcome;
  if (outcome === "implement") {
    return {
      plan: { state: "skipped", detail: ONE_GO },
      accept: { state: "skipped", detail: `${ONE_GO}: its review covers the whole change` },
      part: null,
    };
  }
  if (outcome !== "plan") return null;
  const plan = item.plan;
  if (!plan)
    return { plan: { state: "working", detail: "Proposing the parts" }, accept: null, part: null };
  const n = `${plan.parts.length} parts`;
  if (plan.phase === "proposed") {
    const waiting = item.specApproval?.state === "pending";
    return {
      plan: waiting
        ? { state: "waiting", detail: `Waiting for you to approve the plan (${n})` }
        : { state: "working", detail: `${n}, not started yet` },
      accept: null,
      part: null,
    };
  }
  const part = currentPart(plan);
  const label =
    plan.phase === "building" && part ? `${part.id} of ${plan.parts.length}: ${part.title}` : null;
  return { plan: { state: "passed", detail: n }, accept: acceptStanding(plan), part: label };
}

function acceptStanding(plan: FactoryPlan): PlanStanding["accept"] {
  const accept = plan.accept;
  if (plan.phase === "building" || !accept) return null;
  const waiting = unconfirmedCriteria(accept).length;
  if (accept.state === "waiting") {
    return { state: "waiting", detail: `Confirm ${waiting} criteri${waiting === 1 ? "on" : "a"}` };
  }
  if (accept.state === "asked") return { state: "working", detail: "Checking every criterion" };
  const unverified = accept.criteria.filter((c) => c.verdict === "unverifiable").length;
  if (accept.state === "flagged") {
    return { state: "assumed", detail: `${unverified} unverifiable, flagged` };
  }
  return { state: "passed", detail: `${accept.criteria.length} criteria met` };
}
