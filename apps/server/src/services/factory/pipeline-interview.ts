import {
  checkInterview,
  citedSources,
  type FactoryAnalysisReport,
  type FactoryItem,
  type Investigation,
  interviewHeld,
  isMechanical,
  type Session,
} from "@codefactory/contracts";
import { badRequest } from "../errors";
import type { FactoryContext } from "./context";
import { openInterview, storedInterview } from "./interview";
import { stepAfterInterview } from "./interview-flow";
import { checkSources } from "./interview-sources";
import { analysisComment, comment } from "./pipeline";
import { handedBackStep, INTERVIEW_WAITS } from "./prompts-clarify";
import { specGateOn } from "./spec-approval";
import { IMPLEMENT_NEXT, implementNeedsNewTurn, markImplementPending } from "./tier-apply";

/**
 * The analysis's interview (§10.1 Clarify), for `submitAnalysis`: a feature that isn't marked
 * mechanical hands one in with `implement` or `needs_info`, and it is checked (every checklist
 * topic, every cited source) before anything is recorded. Also the hand-back of a mechanical mark.
 */

/**
 * Whether this analysis must carry an interview: a feature not marked mechanical, deciding to
 * build or asking first, with no interview on record yet (a revised spec, or a fresh analysis
 * after `needs_info`, keeps the one it has).
 */
export function interviewNeeded(item: FactoryItem, report: FactoryAnalysisReport): boolean {
  if (isMechanical(item) || item.interview) return false;
  return (
    report.decision === "implement" ||
    report.decision === "plan" ||
    report.decision === "needs_info"
  );
}

/**
 * Record the analysis with its interview: `investigation` for `implement`, null for `needs_info`
 * (the analyst decides once the answers are in). The questions go on the issue and may hold the
 * item at Clarify; otherwise the answer is the builder's next step.
 */
export async function askInterview(
  ctx: FactoryContext,
  session: Session,
  item: FactoryItem,
  report: FactoryAnalysisReport,
  investigation: Investigation | null,
): Promise<{ recorded: boolean; next: string }> {
  const sub = report.interview;
  if (!sub) {
    throw badRequest(
      "Hand in `interview` with your analysis: the checklist with every topic, and your questions (an empty list when the checklist settles everything).",
      "interview_missing",
    );
  }
  const problems = [
    ...checkInterview(sub),
    ...(await checkSources(ctx, item, session, citedSources(sub))),
  ];
  if (!investigation && !sub.questions.some((q) => q.blocking)) {
    problems.push(
      "`needs_info` needs at least one blocking question; otherwise decide `implement` on your suggestions.",
    );
  }
  if (problems.length > 0) {
    throw badRequest(
      `Nothing was recorded. Fix the interview and call \`factory_submit_analysis\` again:\n${problems.map((p) => `- ${p}`).join("\n")}`,
      "interview_invalid",
    );
  }
  const project = ctx.projects.get(item.projectId);
  const loop = ctx.store.loopOrNew(item.projectId, ctx.now());
  const at = ctx.now().toISOString();
  let updated = item;
  if (investigation) {
    const revising = item.specApproval?.state === "changes_requested";
    updated = ctx.store.updateItem(item.id, (i) => ({
      ...i,
      investigation,
      acceptanceCriteria: report.acceptanceCriteria ?? i.acceptanceCriteria,
      specApproval: null,
      plan: null,
      note: null,
    }));
    const next =
      sub.questions.length > 0
        ? "clarify"
        : investigation.outcome === "plan"
          ? "plan"
          : specGateOn(project, loop)
            ? "spec"
            : "implement";
    await comment(ctx, updated, analysisComment(updated, report.summary, revising, next));
  } else {
    await comment(
      ctx,
      item,
      `**CodeFactory software factory**: analyzed, and it needs answers before deciding. ${report.summary}\n\nNext: Clarify. The questions follow.`,
    );
  }
  const interview = storedInterview(sub, {
    at,
    next: investigation ? "implement" : "reanalyze",
    summary: investigation ? null : report.summary,
  });
  updated = await openInterview(ctx, project, updated, interview, loop.tuning.interviewWaitHours);
  if (interviewHeld(updated)) return { recorded: true, next: INTERVIEW_WAITS };
  // Nothing waits: the answer to this call is the builder's next step.
  const step = stepAfterInterview(ctx, project, loop, updated);
  ctx.store.updateItem(item.id, (i) =>
    i.interview ? { ...i, interview: { ...i.interview, sentAt: at } } : i,
  );
  // The implementation follows on the Implement tier when one is set (`tier-apply.ts`): the
  // builder ends its turn and it starts as a turn of its own. Not a fresh analysis, and not the
  // spec's approval, which have their own steps.
  if (investigation && !step.waitsForSpec && implementNeedsNewTurn(ctx, updated, session)) {
    markImplementPending(ctx, updated);
    return { recorded: true, next: IMPLEMENT_NEXT };
  }
  return { recorded: true, next: step.next };
}

/** `needs_clarify`: the analyst hands the mechanical mark back, and the item runs Clarify. */
export async function handBackMechanical(
  ctx: FactoryContext,
  item: FactoryItem,
  report: FactoryAnalysisReport,
): Promise<{ recorded: boolean; next: string }> {
  const mark = item.mechanical;
  if (!mark || !isMechanical(item)) {
    throw badRequest(
      "`needs_clarify` hands back a mechanical mark, and this item isn't marked mechanical: hand in your analysis with its interview instead.",
      "not_mechanical",
    );
  }
  const at = ctx.now().toISOString();
  ctx.store.updateItem(item.id, (i) => ({
    ...i,
    mechanical: { ...mark, clearedAt: at, clearedReason: report.summary.slice(0, 2_000) },
    note: null,
  }));
  await comment(
    ctx,
    item,
    `**CodeFactory software factory**: not mechanical after all. ${report.summary}\n\nNext: Analyze, with an interview.`,
  );
  return { recorded: true, next: handedBackStep() };
}
