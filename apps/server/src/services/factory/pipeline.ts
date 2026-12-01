import {
  type FactoryAnalysisReport,
  type FactoryItem,
  type FactoryReproductionReport,
  type Investigation,
  interviewHeld,
  isMechanical,
  type Session,
} from "@codefactory/contracts";
import { badRequest, errorMessage } from "../errors";
import { type FactoryContext, raiseInbox } from "./context";
import { askInterview, handBackMechanical, interviewNeeded } from "./pipeline-interview";
import { fixStep, implementStep } from "./prompts";
import { INTERVIEW_WAITS } from "./prompts-clarify";
import { MECHANICAL_NO_PLAN, planStep } from "./prompts-plan";
import { SPEC_AWAITS_APPROVAL } from "./prompts-spec";
import { approvalOnSubmit, raiseSpecInbox, specGateOn, specPending } from "./spec-approval";
import { IMPLEMENT_NEXT, implementNeedsNewTurn, markImplementPending } from "./tier-apply";

/**
 * The first step of the bug and feature pipelines (§10.1). The builder reproduces the bug or
 * analyzes the feature request and reports it; the answer to that tool call is the next step
 * (Create fix, Implement feature), so the same session carries on in the same turn. A bug that
 * doesn't reproduce, or a request that is done already or out of scope, stops here with a
 * comment on the issue. A feature hands in its interview with the analysis (§10.1 Clarify,
 * `pipeline-interview.ts`): its questions may hold it at Clarify, and an unclear request
 * (`needs_info`) waits for its answers instead of stopping. With spec approval on, a feature's
 * spec waits for a person after that (`spec-approval.ts`); the loop sends their decision.
 */

function builderItem(ctx: FactoryContext, session: Session): FactoryItem {
  const item = session.projectId
    ? ctx.store
        .items(session.projectId, ["building"])
        .find((i) => i.builderSessionId === session.id)
    : undefined;
  if (!item) throw badRequest("You are not building a factory work item", "not_a_builder");
  return item;
}

function details(...parts: Array<[string, string | undefined]>): string | null {
  const text = parts
    .filter(([, v]) => v?.trim())
    .map(([label, v]) => `${label}:\n${v?.trim()}`)
    .join("\n\n");
  return text ? text.slice(0, 12_000) : null;
}

export async function comment(ctx: FactoryContext, item: FactoryItem, body: string): Promise<void> {
  if (!item.issue) return;
  await ctx.github
    .comment(item.projectId, item.issue.number, body)
    .catch((error: unknown) => ctx.log?.(`factory: comment: ${errorMessage(error)}`));
}

/** Stop an item after its first step, telling the issue and the user why. */
async function stopAfterInvestigation(
  ctx: FactoryContext,
  item: FactoryItem,
  investigation: Investigation,
  reason: string,
  issueText: string,
): Promise<void> {
  ctx.store.updateItem(item.id, (i) => ({
    ...i,
    stage: "rejected",
    investigation,
    reason,
    note: null,
    finishedAt: ctx.now().toISOString(),
  }));
  await comment(ctx, item, issueText);
  raiseInbox(ctx, {
    id: `inbox:factory-stopped:${item.id}`,
    kind: "automation_result",
    notify: "factory",
    priority: "low",
    projectId: item.projectId,
    sessionId: item.builderSessionId,
    issue: item.issue,
    title: `Factory stopped: ${item.title}`,
    body: `${reason}. Retry it from the factory panel once the issue has what it needs.`,
  });
}

/** `factory_report_reproduction`: the bug pipeline's Reproduce step. */
export async function reportReproduction(
  ctx: FactoryContext,
  session: Session,
  report: FactoryReproductionReport,
): Promise<{ recorded: boolean; next: string }> {
  const item = builderItem(ctx, session);
  if (item.type !== "bug") {
    throw badRequest(`This is a ${item.type ?? "untyped"} item, not a bug`, "wrong_pipeline");
  }
  if (item.investigation) {
    return { recorded: false, next: `Already recorded. Carry on:\n\n${fixStep(item)}` };
  }
  const investigation: Investigation = {
    kind: "reproduction",
    outcome: report.reproduced ? "reproduced" : "not_reproduced",
    summary: report.summary,
    details: details(["Steps", report.steps], ["Output", report.evidence]),
    testPath: report.testPath?.trim() || null,
    at: ctx.now().toISOString(),
  };
  if (!report.reproduced) {
    await stopAfterInvestigation(
      ctx,
      item,
      investigation,
      `Could not reproduce: ${report.summary}`,
      [
        "**CodeFactory software factory**: I could not reproduce this.",
        "",
        report.summary,
        report.steps
          ? `\n<details><summary>What I tried</summary>\n\n${report.steps}\n\n</details>`
          : "",
        "",
        "Please add what's missing (versions, exact steps, expected and actual behaviour). A maintainer can then retry it from CodeFactory.",
      ].join("\n"),
    );
    return {
      recorded: true,
      next: "Recorded as not reproduced. The item stops here and the issue asks for more information. Call `finish` now with outcome `blocked`.",
    };
  }
  const updated = ctx.store.updateItem(item.id, (i) => ({ ...i, investigation, note: null }));
  await comment(
    ctx,
    item,
    [
      `**CodeFactory software factory**: reproduced. ${report.summary}`,
      investigation.testPath ? `\nReproduction: \`${investigation.testPath}\`` : "",
      report.evidence
        ? `\n<details><summary>Failing output</summary>\n\n\`\`\`text\n${report.evidence.replace(/```/g, "ʼʼʼ").slice(0, 6_000)}\n\`\`\`\n\n</details>`
        : "",
      "\nNext: Create fix.",
    ].join("\n"),
  );
  return { recorded: true, next: fixStep(updated) };
}

const STOP_REASON: Record<"already_done" | "out_of_scope", string> = {
  already_done: "Already possible",
  out_of_scope: "Out of scope for the vision",
};

/** `factory_submit_analysis`: the feature pipeline's Analyze step. */
export async function submitAnalysis(
  ctx: FactoryContext,
  session: Session,
  report: FactoryAnalysisReport,
): Promise<{ recorded: boolean; next: string }> {
  const item = builderItem(ctx, session);
  if (item.type !== "feature") {
    throw badRequest(`This is a ${item.type ?? "untyped"} item, not a feature`, "wrong_pipeline");
  }
  // The analyst hands a mechanical mark back: the item runs Clarify after all.
  if (report.decision === "needs_clarify") return handBackMechanical(ctx, item, report);
  if (interviewHeld(item)) return { recorded: false, next: `Already recorded. ${INTERVIEW_WAITS}` };
  // A person asked for changes to the spec on record: this analysis replaces it.
  const revising = item.specApproval?.state === "changes_requested";
  if (item.investigation && !revising) {
    if (specPending(item))
      return { recorded: false, next: `Already recorded. ${SPEC_AWAITS_APPROVAL}` };
    return { recorded: false, next: `Already recorded. Carry on:\n\n${implementStep(item)}` };
  }
  // A mechanical feature is built in one go (§10.1 Mechanical work).
  if (report.decision === "plan" && isMechanical(item)) {
    throw badRequest(
      `${MECHANICAL_NO_PLAN} Decide \`implement\`, or \`needs_clarify\` with the reason to hand the mark back.`,
      "mechanical_no_plan",
    );
  }
  // The interview is checked before anything is recorded (§10.1 Clarify).
  const asks = interviewNeeded(item, report);
  if (report.decision === "needs_info") {
    if (!asks) {
      throw badRequest(
        isMechanical(item)
          ? "This item is marked mechanical: decide `needs_clarify` with the reason to hand the mark back, and the factory asks for an interview."
          : "`needs_info` isn't accepted a second time: your questions were answered or assumed. Decide `implement` now, stating any assumption in the spec, or `already_done` or `out_of_scope`.",
        "needs_info_refused",
      );
    }
    return askInterview(ctx, session, item, report, null);
  }
  const investigation: Investigation = {
    kind: "analysis",
    outcome: report.decision,
    summary: report.summary,
    details: report.spec?.trim().slice(0, 12_000) || null,
    testPath: null,
    at: ctx.now().toISOString(),
  };
  if (report.decision !== "implement" && report.decision !== "plan") {
    const label = STOP_REASON[report.decision];
    await stopAfterInvestigation(
      ctx,
      item,
      investigation,
      `${label}: ${report.summary}`,
      [
        `**CodeFactory software factory**: analyzed, and not building it. **${label}.**`,
        "",
        report.summary,
        "",
        "A maintainer can retry it from CodeFactory once that changes.",
      ].join("\n"),
    );
    return {
      recorded: true,
      next: "Recorded. The item stops here and the issue says why. Call `finish` now with outcome `blocked`.",
    };
  }
  if (asks) return askInterview(ctx, session, item, report, investigation);
  // Planned: the parts come next, and the spec waits for its approval with them (`plan.ts`).
  if (report.decision === "plan") {
    const updated = ctx.store.updateItem(item.id, (i) => ({
      ...i,
      investigation,
      acceptanceCriteria: report.acceptanceCriteria ?? i.acceptanceCriteria,
      specApproval: null,
      plan: null,
      note: null,
    }));
    await comment(ctx, item, analysisComment(updated, report.summary, revising, "plan"));
    return { recorded: true, next: planStep(updated) };
  }
  // With spec approval on (software factory), a person approves the spec before it is built.
  const gated = specGateOn(
    ctx.projects.get(item.projectId),
    ctx.store.loopOrNew(item.projectId, ctx.now()),
  );
  const updated = ctx.store.updateItem(item.id, (i) => ({
    ...i,
    investigation,
    acceptanceCriteria: report.acceptanceCriteria ?? i.acceptanceCriteria,
    specApproval: approvalOnSubmit(ctx, i, gated),
    note: gated ? "Waiting for you to approve the spec" : null,
  }));
  await comment(
    ctx,
    item,
    analysisComment(updated, report.summary, revising, gated ? "spec" : "implement"),
  );
  if (!gated) {
    // With a tier set for the implementation that differs from the session's model, it starts
    // on a turn of its own, on that model (`tier-apply.ts`); else it goes on in this turn.
    if (implementNeedsNewTurn(ctx, updated, session)) {
      markImplementPending(ctx, updated);
      return { recorded: true, next: IMPLEMENT_NEXT };
    }
    return { recorded: true, next: implementStep(updated) };
  }
  raiseSpecInbox(ctx, updated);
  return { recorded: true, next: SPEC_AWAITS_APPROVAL };
}

const NEXT_TEXT = {
  spec: "Next: a maintainer approves the spec in CodeFactory (or asks for changes) before it is built.",
  implement: "Next: Implement.",
  clarify: "Next: Clarify. The questions follow.",
  plan: "Next: Plan. The analyst proposes the parts.",
} as const;

/** The issue's comment on an analysis that decided to build: the spec, its criteria, what's next. */
export function analysisComment(
  item: FactoryItem,
  summary: string,
  revising: boolean,
  next: keyof typeof NEXT_TEXT,
): string {
  return [
    `**CodeFactory software factory**: ${revising ? "revised the analysis" : "analyzed"}. ${summary}`,
    "",
    "<details><summary>Spec</summary>",
    "",
    item.investigation?.details ?? "",
    "",
    "</details>",
    "",
    "Acceptance criteria:",
    ...item.acceptanceCriteria.map((c, i) => `- [ ] ${next === "plan" ? `C${i + 1}. ` : ""}${c}`),
    "",
    NEXT_TEXT[next],
  ].join("\n");
}
