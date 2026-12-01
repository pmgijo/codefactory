import type { GateState } from "./factory-flows";

/**
 * Where the steps that work may skip or that wait on a person stand (Clarify, Plan, Accept), and
 * how `gateTrail` reads each into a gate state. Kept apart from the flows themselves so each file
 * stays small.
 */

/**
 * Where the work's Clarify stands (`GateTrailInput.clarify`): a feature's interview
 * (`clarifyStanding`) or a session's question (`sessionClarifyStanding`).
 * - `working`: nothing is known yet and the step is current (a session that hasn't asked or
 *   changed code yet);
 * - `waiting`: questions wait for answers;
 * - `passed`;
 * - `assumed`: passed on at least one assumption (or built while a question stayed open);
 * - `skipped`: the work had no Clarify (a mechanical feature, a session that built without asking).
 */
export interface ClarifyStanding {
  state: "working" | "waiting" | "passed" | "assumed" | "skipped";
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

/**
 * The Clarify step's state from its standing: Skipped all along when the work has no Clarify (a
 * mechanical feature, a session that built without asking), Waiting on a person while questions
 * wait, and once passed, Passed on an assumption when one was made.
 */
export function clarifyState(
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
export function standingState(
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
