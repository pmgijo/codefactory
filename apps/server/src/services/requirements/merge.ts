import type {
  BriefOpenQuestion,
  BriefRequirement,
  BriefWorkItem,
  RequirementsDraft,
  RequirementsDraftParsed,
  UpdateRequirementRequest,
  WorkBreakdownInput,
} from "@codefactory/contracts";
import { WorkBreakdownInput as BreakdownSchema } from "@codefactory/contracts";

/**
 * How a new draft from the analyst meets the people's work on the last one (§12.9). People's
 * decisions, comments and edits stay with the requirement's id; an answered question stays
 * answered. A requirement a person accepted whose meaning the analyst changed goes back to
 * `proposed`, so nobody approves words they never read.
 */
export function mergeDraft(
  previous: RequirementsDraft | null,
  submitted: RequirementsDraftParsed,
  now: Date,
): RequirementsDraft {
  const before = new Map(previous?.requirements.map((r) => [r.id, r]));
  const requirements: BriefRequirement[] = submitted.requirements.map((r) => {
    const old = before.get(r.id);
    if (!old) return { ...r, status: "proposed", edited: false, comment: "" };
    if (old.edited) {
      // The person's words win; the analyst's other fields (sources, fit, links) are taken.
      return {
        ...r,
        title: old.title,
        statement: old.statement,
        priority: old.priority,
        acceptance: old.acceptance,
        status: old.status,
        edited: true,
        comment: old.comment,
      };
    }
    const changed = old.statement !== r.statement || old.priority !== r.priority;
    const status = changed && old.status === "accepted" ? "proposed" : old.status;
    return { ...r, status, edited: false, comment: old.comment };
  });
  // A requirement the analyst dropped that a person decided on stays, so the decision isn't lost.
  const kept = new Set(requirements.map((r) => r.id));
  for (const old of previous?.requirements ?? []) {
    if (!kept.has(old.id) && old.status !== "proposed") requirements.push(old);
  }
  const answers = new Map(previous?.questions.map((q) => [q.id, q]));
  const questions: BriefOpenQuestion[] = submitted.questions.map((q) => {
    const old = answers.get(q.id);
    return { ...q, answer: old?.answer ?? null, answeredAt: old?.answeredAt ?? null };
  });
  return {
    ...submitted,
    requirements,
    questions,
    round: (previous?.round ?? 0) + 1,
    submittedAt: now.toISOString(),
  };
}

/** A person's edit or decision on one requirement. */
export function editRequirement(
  draft: RequirementsDraft,
  id: string,
  req: UpdateRequirementRequest,
): RequirementsDraft | null {
  const index = draft.requirements.findIndex((r) => r.id === id);
  const old = draft.requirements[index];
  if (!old) return null;
  const textChanged =
    (req.title !== undefined && req.title !== old.title) ||
    (req.statement !== undefined && req.statement !== old.statement) ||
    (req.priority !== undefined && req.priority !== old.priority) ||
    (req.acceptance !== undefined && req.acceptance.join("\n") !== old.acceptance.join("\n"));
  const next: BriefRequirement = {
    ...old,
    ...(req.title !== undefined ? { title: req.title } : {}),
    ...(req.statement !== undefined ? { statement: req.statement } : {}),
    ...(req.priority !== undefined ? { priority: req.priority } : {}),
    ...(req.acceptance !== undefined ? { acceptance: req.acceptance } : {}),
    ...(req.comment !== undefined ? { comment: req.comment } : {}),
    ...(req.status !== undefined ? { status: req.status } : {}),
    edited: old.edited || textChanged,
  };
  const requirements = [...draft.requirements];
  requirements[index] = next;
  return { ...draft, requirements };
}

/**
 * The analyst's breakdown, checked against the accepted requirements, merged with the items
 * already raised: an item that became an issue keeps its issue links and isn't replaced.
 * Returns the problems instead when the breakdown can't be used.
 */
export function mergeBreakdown(
  draft: RequirementsDraft,
  existing: BriefWorkItem[],
  input: WorkBreakdownInput,
): { items: BriefWorkItem[] } | { problems: string[] } {
  const parsed = BreakdownSchema.parse(input);
  const accepted = new Set(
    draft.requirements.filter((r) => r.status === "accepted").map((r) => r.id),
  );
  const ids = new Set(parsed.items.map((i) => i.id));
  const problems: string[] = [];
  if (ids.size !== parsed.items.length) problems.push("Two items share an id.");
  for (const item of parsed.items) {
    const unknown = item.requirementIds.filter((r) => !accepted.has(r));
    if (unknown.length) {
      problems.push(`${item.id} names ${unknown.join(", ")}, which aren't accepted requirements.`);
    }
    for (const dep of [...item.dependsOn, ...(item.parentId ? [item.parentId] : [])]) {
      if (!ids.has(dep)) problems.push(`${item.id} names ${dep}, which isn't an item.`);
    }
  }
  const covered = new Set(parsed.items.flatMap((i) => i.requirementIds));
  const missing = [...accepted].filter((r) => !covered.has(r));
  if (missing.length) problems.push(`No item covers ${missing.join(", ")}.`);
  if (problems.length) return { problems };

  const raised = new Map(existing.filter((i) => i.issues.length).map((i) => [i.id, i]));
  const items: BriefWorkItem[] = parsed.items.map((i) => raised.get(i.id) ?? { ...i, issues: [] });
  for (const item of raised.values()) if (!ids.has(item.id)) items.push(item);
  return { items };
}
