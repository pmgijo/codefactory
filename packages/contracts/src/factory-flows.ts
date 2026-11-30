import { z } from "zod";
import { PipelineStep, type WorkType } from "./factory-pipeline";

/**
 * The flows of agent work (§10.1), defined once: each kind of work is an ordered list of steps,
 * and every step names its worker and the gate that lets the work leave it. The pipeline
 * diagram, the step trail and the gate rail all read this, so a new step is one edit.
 *
 * `gateTrail` turns a piece of work into its steps with a gate state each. Its input names only
 * what the trail needs, so a factory item supplies it today and a session's work can later.
 */

/**
 * Who works on a step: `nobody` (code does it, or the work waits), the `analyst` and the
 * `builder` (the session that carries the work), the independent `reviewer`, or a `person`.
 */
export const WorkerRole = z.enum(["nobody", "analyst", "builder", "reviewer", "person", "agent"]);
export type WorkerRole = z.infer<typeof WorkerRole>;

/** One step of a flow. */
export const FlowStep = z.object({
  id: PipelineStep,
  /** Who normally works on it. */
  worker: WorkerRole,
  /** What must hold before the work leaves the step, in plain words. */
  gate: z.string().min(1).max(200),
});
export type FlowStep = z.infer<typeof FlowStep>;

/**
 * The state of a step's gate:
 * - `locked`: an earlier step hasn't cleared;
 * - `working`: the step is the current one and its worker (or CodeFactory) is on it;
 * - `checking`: CodeFactory is running the gate's commands;
 * - `waiting_person`: it waits for a person;
 * - `passed`: the gate cleared;
 * - `passed_assumed`: it cleared with at least one flagged assumption;
 * - `failed`: the work stopped at this step;
 * - `skipped`: the flow has the step but this work doesn't need it;
 * - `off`: the gate exists but is turned off for this work, so nothing checked it.
 *
 * `checking` and `off` are returned for the Gates step only, from the standing of the pull
 * request gates (`GateTrailInput.gates`); `skipped` for the Gates step the same way, for the
 * Review step of work nobody reviews (`GateTrailInput.reviewSkipped`), for Clarify (a mechanical
 * feature, or work analyzed before Clarify existed), and for Plan and Accept (a feature built in
 * one go); `passed_assumed` for Clarify, from its interview (`GateTrailInput.clarify`), and for
 * Accept when a criterion was flagged unverifiable (`GateTrailInput.plan`).
 */
export const GateState = z.enum([
  "locked",
  "working",
  "checking",
  "waiting_person",
  "passed",
  "passed_assumed",
  "failed",
  "skipped",
  "off",
]);
export type GateState = z.infer<typeof GateState>;

const INTAKE: FlowStep = { id: "intake", worker: "nobody", gate: "The work's type is identified" };
const MERGE: FlowStep = { id: "merge", worker: "nobody", gate: "Every merge check passes" };
/** The gates on the pull request (§10.1): CodeFactory runs them on each head, before the review. */
const GATES: FlowStep = {
  id: "gates",
  worker: "nobody",
  gate: "The pull request gates pass on the head",
};

/** The steps of each flow, in order. */
export const FLOWS: Record<WorkType, readonly FlowStep[]> = {
  bug: [
    INTAKE,
    { id: "reproduce", worker: "builder", gate: "A reproduction is reported" },
    { id: "implement", worker: "builder", gate: "The fix is pushed as a pull request" },
    GATES,
    { id: "review", worker: "reviewer", gate: "An approval that covers the head" },
    MERGE,
  ],
  feature: [
    INTAKE,
    { id: "analyze", worker: "analyst", gate: "The analysis is submitted and its spec accepted" },
    { id: "clarify", worker: "nobody", gate: "No blocking question is open" },
    // A feature too large for one go is built in planned parts; one built in one go skips it.
    {
      id: "plan",
      worker: "analyst",
      gate: "The plan passes validation and, where approval is on, a person approved it",
    },
    // For a planned feature, Implement, Gates and Review are those of the part being built.
    { id: "implement", worker: "builder", gate: "The feature is pushed as a pull request" },
    GATES,
    { id: "review", worker: "reviewer", gate: "An approval that covers the head" },
    { id: "accept", worker: "reviewer", gate: "Every criterion of the feature met, with evidence" },
    MERGE,
  ],
  docs: [
    INTAKE,
    { id: "implement", worker: "builder", gate: "The change is pushed as a pull request" },
    GATES,
    // A change that touches only documentation has no agent review.
    { id: "review", worker: "nobody", gate: "The checks pass on the pull request" },
    MERGE,
  ],
};

/**
 * The flow of a session's own work outside the factory (§16.4): the session implements, CodeFactory
 * runs the project's gates on its pull request, another agent reviews it, and a person merges.
 * It has no Intake, since nothing identifies a type, and its worker is the `agent` the person is
 * talking to.
 */
export const SESSION_FLOW: readonly FlowStep[] = [
  { id: "implement", worker: "agent", gate: "The work is pushed as a pull request" },
  GATES,
  { id: "review", worker: "reviewer", gate: "A review of the head" },
  { id: "merge", worker: "person", gate: "Every gate passed, or you allowed it" },
];

/** A flow: a factory work type's, or `session` for a session's own work. */
export type FlowType = WorkType | "session";

/** The steps of a type's flow. Work without a type (from before the flows) runs as a feature. */
export function flowSteps(type: FlowType | null): readonly FlowStep[] {
  if (type === "session") return SESSION_FLOW;
  return FLOWS[type ?? "feature"];
}

/** The flow's first step after Intake: where queued work waits for a free agent. */
export function firstWorkStep(type: WorkType | null): PipelineStep {
  return (flowSteps(type)[1] ?? INTAKE).id;
}

/**
 * Where the gates on the work's pull request stand on its head: `checking` (they run, or wait to),
 * `passed`, `failed`, `skipped` (the project has none, or this work doesn't need them) or `off`
 * (they are switched off for this work, so nothing checked it: shown as Off, never as missing).
 */
export const GatesStanding = z.enum(["checking", "passed", "failed", "skipped", "off"]);
export type GatesStanding = z.infer<typeof GatesStanding>;

/** The Gates step's line when it passed in a project that sets no pull request gates. */
export const DIFF_RULES_ONLY = "Diff rules only, no gates set";

/** Where a feature's interview stands, for its Clarify step (`GateTrailInput.clarify`). */
export interface ClarifyStanding {
  state: "waiting" | "passed" | "assumed" | "skipped";
  detail: string | null;
}

/** Where a step that work may skip stands: Plan or Accept (`GateTrailInput.plan`). */
export interface StepStanding {
  state: "working" | "waiting" | "passed" | "assumed" | "skipped";
  detail: string | null;
}

/**
 * A feature's Plan and Accept (§10.1 Plan, Parts and Accept): each step's standing, null when
 * nothing is known yet, and `part`, the part being built ("P2 of 4"), shown on Implement, Gates
 * and Review while it is built.
 */
export interface PlanStanding {
  plan: StepStanding | null;
  accept: StepStanding | null;
  part: string | null;
}

/** What `gateTrail` needs to know about a piece of work. */
export interface GateTrailInput {
  /** Its flow; null runs as a feature. */
  type: FlowType | null;
  /**
   * Where it is: a step of its flow, or `queued` (waits for a free agent), `ignored` (not taken
   * on), `done` (merged) or `stopped`.
   */
  step: PipelineStep;
  /** It merged and CI on the default branch is still watched. */
  watching?: boolean;
  /** A person's approval is pending at its analysis. */
  approvalPending?: boolean;
  /** Its merge waits for a person. */
  mergeWaitsOnPerson?: boolean;
  /** It stopped because its merge was reverted: it stopped at Merge. */
  reverted?: boolean;
  /** Its flow's first working step (reproduce, analyze) cleared, so it may be built. */
  prepared?: boolean;
  /**
   * Where its interview stands (§10.1 Clarify, `clarifyStanding`): `waiting` (questions wait for
   * answers), `passed`, `assumed` (passed on at least one assumption) or `skipped` (a mechanical
   * feature), with its line. Absent or null: none is known, and the Clarify step reads like any
   * other step.
   */
  clarify?: ClarifyStanding | null;
  /**
   * Its Plan and Accept (`planStanding`). Absent or null: none is known, and those steps read like
   * any other step.
   */
  plan?: PlanStanding | null;
  /** Its pull request, when it has one. */
  pr: { state: "draft" | "open" | "closed" | "merged" } | null;
  /**
   * Where the gates on its pull request stand; absent or null when that isn't known (no pull
   * request yet, work from before the gates). The Gates step then reads like any other step.
   */
  gates?: GatesStanding | null;
  /**
   * The Gates step passed on the diff rules alone: the project sets no pull request gates. The
   * step then says so on the rail (`DIFF_RULES_ONLY`), so "Passed" isn't read as "gates passed".
   */
  gatesDiffRulesOnly?: boolean;
  /**
   * One line on where the gates stand, in the words of whoever knows (a session's pull request
   * gates say what they wait for, such as "its commits have to be pushed"). The Gates step shows
   * it in place of its standard line for `checking`, `failed` and `off`.
   */
  gatesDetail?: string | null;
  /**
   * The Gates step shows `gates` before the work has reached it: a session's turn gates have a
   * result before it opens a pull request, and gates that are off are Off from the start.
   */
  gatesEarly?: boolean;
  /**
   * Nobody reviews this work (a session's default review is switched off and none was asked
   * for): the Review step then reads Skipped once the work is past it, not Passed.
   */
  reviewSkipped?: boolean;
  builderSessionId: string | null;
  reviewerSessionId: string | null;
  /** The session working on it right now. */
  activeSessionId: string | null;
}

/** One step of a piece of work's flow, as the gate rail shows it. */
export interface GateTrailStep {
  step: PipelineStep;
  /** Who did, does or will do the step. */
  worker: WorkerRole;
  gate: string;
  state: GateState;
  /** The work is at this step now (a queued one: the step it waits to start). */
  current: boolean;
  /** The worker's session, when one is known. */
  sessionId: string | null;
  /** What the step waits on or why it stands out, when it isn't plain work. */
  detail: string | null;
}

/**
 * The step stopped work stopped at. Nothing records it, so it is read from what the work has: a
 * reverted merge or a merged pull request means it stopped at Merge, any other pull request means Review, a
 * cleared first step means Implement, and otherwise the flow's first step after Intake.
 */
function stoppedAt(input: GateTrailInput, steps: readonly FlowStep[]): number {
  const index = (id: PipelineStep) => steps.findIndex((s) => s.id === id);
  if (input.reverted || input.pr?.state === "merged") return index("merge");
  // Its gates failed: it never reached the review.
  if (input.pr) return index(input.gates === "failed" ? "gates" : "review");
  if (input.prepared) return index("implement");
  return 1;
}

/**
 * The session of a step's worker. A step that hasn't started has none: nobody worked on it yet,
 * so there is nothing to open.
 */
function sessionOf(
  step: FlowStep,
  at: "before" | "current" | "after",
  input: GateTrailInput,
): string | null {
  if (at === "after" || step.id === "intake" || step.id === "merge") return null;
  // CodeFactory runs the gates itself, and Clarify waits on answers: no session works on them.
  if (step.id === "gates" || step.id === "clarify") return null;
  if (step.id === "review" || step.id === "accept") {
    // While it is reviewed, the session at work is the reviewer's, also before its id is known.
    const active = at === "current" && step.worker === "reviewer" ? input.activeSessionId : null;
    return input.reviewerSessionId ?? active;
  }
  return at === "current"
    ? (input.activeSessionId ?? input.builderSessionId)
    : input.builderSessionId;
}

/** Each step of the work's flow with its gate state, its worker's session and a line of detail. */
export function gateTrail(input: GateTrailInput): GateTrailStep[] {
  const steps = flowSteps(input.type);
  const queued = input.step === "queued";
  const stopped = input.step === "stopped";
  let at: number;
  if (input.step === "done") at = steps.length;
  else if (input.step === "ignored") at = -1;
  else if (queued) at = 1;
  else if (stopped) at = stoppedAt(input, steps);
  else {
    at = steps.findIndex((s) => s.id === input.step);
    // A step its flow doesn't have (its type changed since): its first working step.
    if (at === -1) at = 1;
  }
  // The gates come before the review: while they run or have failed, the work is at Gates,
  // though its pipeline step says Review.
  const gatesAt = steps.findIndex((s) => s.id === "gates");
  if (input.step === "review" && gatesAt !== -1) {
    if (input.gates === "checking" || input.gates === "failed") at = gatesAt;
  }
  return steps.map((step, i) => {
    const here = i === at;
    let state: GateState = at === -1 || i > at ? "locked" : i < at ? "passed" : "working";
    let detail: string | null = null;
    let worker = step.worker;
    if (here && queued) {
      state = "locked";
      detail = "Waiting for a free agent";
    } else if (here && stopped) {
      state = "failed";
      detail = input.reverted ? "Reverted" : "Stopped here";
    } else if (here && step.id === "analyze" && input.approvalPending) {
      state = "waiting_person";
      detail = "Waiting for you to approve the spec";
    } else if (step.id === "clarify" && input.clarify) {
      ({ state, detail } = clarifyState(input.clarify, state, here));
    } else if (step.id === "plan" && input.plan?.plan) {
      ({ state, detail } = standingState(input.plan.plan, state, here));
    } else if (step.id === "accept" && input.plan?.accept) {
      ({ state, detail } = standingState(input.plan.accept, state, here));
    } else if (here && step.id === "merge" && input.watching) {
      detail = "Merged; watching CI on the default branch";
    } else if (here && step.id === "merge" && input.mergeWaitsOnPerson) {
      state = "waiting_person";
      detail = "Waiting for you to merge";
      worker = "person";
    } else if (step.id === "review" && input.reviewSkipped && i < at) {
      state = "skipped";
      detail = "No review was asked for";
    } else if (step.id === "gates" && input.gates && (i <= at || input.gatesEarly)) {
      // The Gates step shows where the gates themselves stand, once the work has reached it
      // (or from the start, for work whose gates have a standing before its pull request).
      state = input.gates;
      if (here && state === "checking") detail = "Running the pull request gates";
      if (here && state === "failed") detail = "The pull request gates failed";
      // Shown wherever the work is now: nothing but the diff rules stood behind this pass.
      if (state === "passed" && input.gatesDiffRulesOnly) detail = DIFF_RULES_ONLY;
      // Gates that are off say so wherever the work is, so nothing reads as checked.
      if (state === "off") detail = "Switched off: nothing checked this work";
      // Whoever knows what the gates wait on or why they failed says it in their own words.
      if (input.gatesDetail && (state === "off" || state === "checking" || state === "failed")) {
        detail = input.gatesDetail;
      }
    }
    // The part being built, on the steps that are that part's.
    const partStep = step.id === "implement" || step.id === "gates" || step.id === "review";
    if (here && partStep && input.plan?.part && !detail) detail = input.plan.part;
    const current = here && !stopped;
    // A queued step waits for an agent, and a step past the current one hasn't started.
    const started = i < at || (here && !queued);
    const sessionId = sessionOf(step, !started ? "after" : current ? "current" : "before", input);
    // A docs change that touches more than documentation gets a reviewer after all.
    if (step.id === "review" && sessionId && worker === "nobody") worker = "reviewer";
    return { step: step.id, worker, gate: step.gate, state, current, sessionId, detail };
  });
}

/**
 * The Clarify step's state from its interview's standing: Skipped all along when the work has no
 * Clarify (a mechanical feature), Waiting on a person while questions wait, and once passed, Passed
 * on an assumption when one was made.
 */
function clarifyState(
  clarify: ClarifyStanding,
  state: GateState,
  here: boolean,
): { state: GateState; detail: string | null } {
  if (clarify.state === "skipped") return { state: "skipped", detail: clarify.detail };
  if (state === "locked") return { state, detail: null };
  if (here && clarify.state === "waiting") {
    return { state: "waiting_person", detail: clarify.detail };
  }
  if (state === "passed" && clarify.state === "assumed") {
    return { state: "passed_assumed", detail: clarify.detail };
  }
  return { state, detail: clarify.detail };
}

/**
 * Plan's or Accept's state from its standing: Skipped all along when the work doesn't have it (a
 * feature built in one go, a mechanical one), Waiting on a person when it waits here, Passed on an
 * assumption when Accept flagged a criterion it couldn't verify.
 */
function standingState(
  standing: StepStanding,
  state: GateState,
  here: boolean,
): { state: GateState; detail: string | null } {
  if (standing.state === "skipped") return { state: "skipped", detail: standing.detail };
  if (state === "locked") return { state, detail: null };
  if (here && standing.state === "waiting") {
    return { state: "waiting_person", detail: standing.detail };
  }
  if (state === "passed" && standing.state === "assumed") {
    return { state: "passed_assumed", detail: standing.detail };
  }
  return { state, detail: standing.detail };
}
