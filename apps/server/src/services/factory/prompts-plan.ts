import {
  ACCEPT_FIX_ROUNDS_MAX,
  criterionIds,
  currentPart,
  type FactoryItem,
  type FactoryPlan,
  PLAN_PARTS_MAX,
  PLAN_PARTS_MIN,
  type PlanPart,
} from "@codefactory/contracts";
import { answersBlock, reviewerAssumptions } from "./prompts-clarify";

/**
 * Prompts of planned features (§10.1 Plan, Parts and Accept): the analyst's Plan step, a part's
 * step for the builder, the reviewer's part review and its brief's plan section, and Accept. Only
 * a planned feature's sessions get them, so the other briefs stay as they were.
 */

/** The feature's criteria with their ids: "C1. A CSV downloads". */
function criteriaWithIds(item: FactoryItem): string {
  const ids = criterionIds(item.acceptanceCriteria);
  return item.acceptanceCriteria.length > 0
    ? item.acceptanceCriteria.map((c, i) => `${ids[i]}. ${c}`).join("\n")
    : "(none)";
}

/** The plan's parts as the issue, the inbox and the approval page show them. */
export function planText(plan: FactoryPlan): string {
  return plan.parts
    .map((p, i) => `${i + 1}. **${p.title}** (${p.criteria.join(", ")}): ${p.summary}`)
    .join("\n");
}

/** The analysis's line for `plan`, beside `implement` (Analyze step). */
export const PLAN_DECIDE =
  "- Decide `plan` instead of `implement` when the work is too large to build and review in one go: it is then built in 2 to 8 ordered parts on one branch, each checked before the next, and merged once. It carries the spec and criteria like `implement`; you propose the parts in the next step.";

/** The Plan step: the analyst proposes the parts. */
export function planStep(item: FactoryItem): string {
  return [
    "**Plan** (the feature is built in planned parts): propose the parts with `factory_submit_plan`. Don't build anything yet and don't open a pull request.",
    ...(answersBlock(item) ? ["", answersBlock(item) ?? ""] : []),
    "",
    "The feature's criteria, by id:",
    criteriaWithIds(item),
    "",
    `- ${PLAN_PARTS_MIN} to ${PLAN_PARTS_MAX} parts, in build order: each builds on the ones before it on the same branch. Put the least certain piece first, so a wrong approach shows before most of the work is done.`,
    "- Each part: a `title`, a short `summary` of what it delivers, the `criteria` it owns (by id), a `proof` for each of them (the test or command that shows it holds), and `expectedFiles` (a hint, not enforced).",
    "- Every criterion is owned by a part, and every part owns at least one. CodeFactory refuses a plan that breaks either rule, and says what to fix.",
  ]
    .filter((l) => l !== "")
    .join("\n");
}

/** What the analyst hears when its plan waits (for a person's approval, or its turn). */
export const PLAN_WAITS =
  "Recorded. Your plan waits before it is built: for a person's approval, or for the project's planned feature in flight to finish. End your turn now, and don't change any files or open a pull request. CodeFactory sends you Part 1 when it starts.";

/** A builder's step while its plan waits. */
export const PLAN_PENDING_STEP =
  "Your plan waits before it is built (a person's approval, or the project's planned feature in flight): end your turn now, and don't change any files or open a pull request. CodeFactory sends you Part 1 when it starts.";

function partLines(item: FactoryItem, part: PlanPart): string[] {
  const text = new Map(item.plan?.criteria.map((c) => [c.id, c.text]));
  return [
    `**${part.id}: ${part.title}**`,
    part.summary,
    "",
    "Criteria it owns, and their proof:",
    ...part.criteria.map((id) => {
      const proof = part.proof.find((p) => p.criterion === id)?.how;
      return `- ${id}. ${text.get(id) ?? ""}${proof ? `\n  Proof: ${proof}` : ""}`;
    }),
    ...(part.expectedFiles.length > 0
      ? ["", `Expected files (a hint): ${part.expectedFiles.join(", ")}`]
      : []),
  ];
}

/**
 * The builder's step for the part being built: its criteria, proof and expected files, what was
 * built before it, and how it ends (the first part opens the draft pull request).
 */
export function partStep(item: FactoryItem): string {
  const plan = item.plan;
  const part = currentPart(plan);
  if (!plan || !part) return PLAN_PENDING_STEP;
  const n = (plan.current ?? 0) + 1;
  const first = n === 1;
  const done = plan.parts.filter((p) => p.state === "approved");
  const pr = item.pr ? `#${item.pr.number}` : "the pull request";
  return [
    `**Part ${n} of ${plan.parts.length}**${part.kind === "fix" ? " (a fix part: Accept found these criteria not met)" : ""}. Build this part only, on the same branch; the parts after it come later.`,
    "",
    ...partLines(item, part),
    ...(done.length > 0
      ? ["", `Approved already: ${done.map((p) => `${p.id} (${p.title})`).join(", ")}.`]
      : []),
    ...(first && item.investigation?.details
      ? ["", "<spec>", item.investigation.details.trim(), "</spec>"]
      : []),
    ...(first && answersBlock(item) ? ["", answersBlock(item) ?? ""] : []),
    "",
    first
      ? "- Write the part with the tests that prove its criteria, run the project's tests and linters, commit, and open the pull request as a draft with `create_pull_request` (it stays a draft until the whole feature is accepted). Its body describes the feature and has a `## Test results` section; update it as later parts land."
      : `- First bring your worktree up to date with the branch (\`git pull\`): CodeFactory brought it up to date with the default branch after the last part. Then write the part with the tests that prove its criteria, run the project's tests and linters, commit and push with \`create_pull_request\` (it updates ${pr}).`,
    "- The gates run after your turn, then the reviewer reviews this part's commits. Approved, CodeFactory sends you the next part; changes requested come back to you.",
    "- If the part can't be built as planned, call `finish` with outcome `blocked` and say why: don't build something else instead.",
  ].join("\n");
}

/**
 * The Revise plan step (§10.1 Plan revisions): the approved parts stay; the analyst replaces the
 * rest, on the same criteria, through `factory_submit_plan`.
 */
export function planRevisionStep(item: FactoryItem): string {
  const plan = item.plan;
  if (!plan) return planStep(item);
  const kept = plan.parts.filter((p) => p.state === "approved");
  const rest = plan.parts.filter((p) => p.state !== "approved");
  const why = plan.blocked
    ? `${plan.blocked.part} can't be built as planned: ${plan.blocked.reason}`
    : null;
  const asked = plan.revising?.by !== "auto" && plan.revising?.note ? plan.revising.note : null;
  return [
    "**Revise plan**: the parts not yet approved are proposed again. Don't build anything in this step.",
    ...(why ? ["", `Why: ${why}`] : []),
    ...(asked ? ["", `<request>\n${asked.replace(/<\/?request>/gi, "")}\n</request>`] : []),
    "",
    "The feature's criteria, by id (they don't change):",
    criteriaWithIds(item),
    "",
    kept.length > 0
      ? `Approved, and kept as they are: ${kept.map((p) => `${p.id} (${p.title}, ${p.criteria.join(", ")})`).join("; ")}.`
      : "No part is approved yet.",
    `To replace: ${rest.map((p) => `${p.id} (${p.title})`).join("; ")}.`,
    "",
    "- Call `factory_submit_plan` with only the new parts, in build order, from the current one on. With the approved parts they must own every criterion, each with its proof; the plan stays within 8 parts.",
    "- Whatever the current part pushed stays on the branch: the first new part's review covers it, so build on it or revert it there.",
    "- The revised plan may wait for a person's approval; CodeFactory sends you the next part when it starts.",
  ].join("\n");
}

/** The step a builder gets after the analysis decided `plan`: propose the parts, or build one. */
export function plannedStep(item: FactoryItem): string {
  if (!item.plan) return planStep(item);
  if (item.plan.revising) return planRevisionStep(item);
  if (item.plan.phase === "proposed") return PLAN_PENDING_STEP;
  return partStep(item);
}

/** The plan section of the reviewer's brief: one part at a time, then Accept. */
export function planReviewBlock(item: FactoryItem): string | null {
  const plan = item.plan;
  const part = currentPart(plan);
  if (!plan || !part || plan.phase !== "building") return null;
  return [
    `This feature is built in ${plan.parts.length} planned parts on one branch, and you review them one at a time. Review **only part ${(plan.current ?? 0) + 1}** now:`,
    ...partLines(item, part),
    rangeLine(part),
    "Your verdict's `criteria` cover this part's criteria. Later parts aren't built yet: don't request changes for what they will add. After the last part you are asked to accept the whole feature against every criterion.",
  ].join("\n");
}

function rangeLine(part: PlanPart): string {
  if (!part.baseHead) return "It is the first part: the whole pull request so far.";
  return `Its commits are those since \`${part.baseHead}\`, the head the part before it was approved at: \`git log --no-merges ${part.baseHead}..HEAD\` and their diffs. If the default branch was merged in since, leave its changes out (\`git diff ${part.baseHead}...HEAD\` against the merge base, or \`git range-diff\` after a rebase).`;
}

/** Ask the reviewer to review the part just pushed, or its revision. */
export function partReviewPrompt(item: FactoryItem): string {
  const plan = item.plan;
  const part = currentPart(plan);
  if (!plan || !part) return "";
  const revision = item.attempts > 0;
  return [
    `${revision ? "The author revised" : "The author pushed"} **part ${(plan.current ?? 0) + 1} of ${plan.parts.length}** of pull request #${item.pr?.number ?? "?"}. Review this part only:`,
    "",
    ...partLines(item, part),
    "",
    rangeLine(part),
    "Submit one fresh verdict with `factory_submit_review`, its `criteria` covering this part's criteria. CI isn't waited for between parts: the gates ran on this head, and CI must pass on the final head before the merge. Your local environment is never a reason to request changes.",
  ].join("\n");
}

/** Accept: the reviewer's last verdict, one per criterion of the feature. */
export function acceptPrompt(item: FactoryItem, head: string | null): string {
  const assumed = reviewerAssumptions(item);
  return [
    `**Accept**: every part of pull request #${item.pr?.number ?? "?"} is approved. Check the whole change${head ? ` at \`${head}\`` : ""} against each criterion the feature started with, before anything merges:`,
    criteriaWithIds(item),
    ...(answersBlock(item) ? ["", answersBlock(item) ?? ""] : []),
    ...(assumed ? ["", assumed] : []),
    "",
    "For every criterion give a verdict with evidence: `met`, `not_met` or `unverifiable` (you can't show it either way here), and the evidence: a command and its output, or a file and line. Submit them all with `factory_submit_acceptance`, leaving none out.",
    `A criterion not met gets a fix part on the same pull request (at most ${ACCEPT_FIX_ROUNDS_MAX} rounds), which you review and accept again.`,
  ].join("\n");
}

/** To a reviewer that ended its turn without Accept's verdict. */
export const ACCEPT_NUDGE =
  "You ended your turn without Accept's verdict. Call `factory_submit_acceptance` now: one verdict per criterion of the feature (`met`, `not_met` or `unverifiable`), each with its evidence.";

/** The Analyze step's line for a mechanical feature: built in one go. */
export const MECHANICAL_NO_PLAN =
  "A mechanical feature is built in one go: it can't decide `plan`.";
