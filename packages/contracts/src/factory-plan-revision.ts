import {
  criterionIds,
  type FactoryPlan,
  type FactoryPlanSubmission,
  PLAN_PARTS_MAX,
  PLAN_PARTS_MIN,
  PLAN_REVISIONS_MAX,
  partProblems,
} from "./factory-plan";

/**
 * A plan revised while it is built (§10.1 Plan revisions): only the parts not yet approved are
 * replaced, and the feature's criteria never change (a change to them is a change to the spec).
 * Pure, like `validatePlan`.
 */

/**
 * What code refuses in a revision (empty: valid). `sub` holds the new parts, from the first part
 * not approved on; `criteria` are the item's criteria now. The approved parts stay as they are.
 */
export function validatePlanRevision(
  plan: FactoryPlan,
  sub: FactoryPlanSubmission,
  criteria: readonly string[],
): string[] {
  const problems: string[] = [];
  if (plan.phase !== "building" || plan.current === null) {
    return ["Only a plan being built can be revised."];
  }
  const same =
    criteria.length === plan.criteria.length &&
    criteria.every((c, i) => plan.criteria[i]?.text === c);
  if (!same) {
    problems.push(
      "The feature's criteria changed since the plan: a revision keeps them. A change to the criteria is a change to the spec.",
    );
  }
  const kept = plan.parts.filter((p) => p.state === "approved");
  const planned = kept.filter((p) => p.kind === "planned").length + sub.parts.length;
  if (sub.parts.length === 0) problems.push("A revision has at least one new part.");
  if (planned > PLAN_PARTS_MAX) {
    problems.push(
      `With the ${kept.length} approved parts the plan would have ${planned} parts: at most ${PLAN_PARTS_MAX}.`,
    );
  }
  if (kept.length + sub.parts.length < PLAN_PARTS_MIN) {
    problems.push(`A plan has at least ${PLAN_PARTS_MIN} parts: one part is an ordinary feature.`);
  }
  const ids = new Set(criterionIds(plan.criteria.map((c) => c.text)));
  const owned = new Set(kept.flatMap((p) => p.criteria));
  problems.push(...partProblems(sub.parts, ids, owned, kept.length + 1));
  for (const id of ids) {
    if (!owned.has(id)) problems.push(`No part owns \`${id}\`: it would never be built.`);
  }
  return problems;
}

/** Whether another revision may be made, or a request stops the feature for a person. */
export function mayRevise(plan: FactoryPlan): boolean {
  return plan.revisions.length < PLAN_REVISIONS_MAX;
}
