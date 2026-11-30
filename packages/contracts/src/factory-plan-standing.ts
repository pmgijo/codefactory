import type { PlanStanding } from "./factory-flows";
import { type FactoryMechanical, isMechanical } from "./factory-mechanical";
import { currentPart, type FactoryPlan, unconfirmedCriteria } from "./factory-plan";

/** A planned feature's Plan and Accept on the gate rail (§10.1 Plan and Accept). */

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
