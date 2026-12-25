import {
  type FactoryItem,
  type FactoryLoop,
  isFactoryMode,
  type Project,
  planInProgress,
  type ReviewVerdict,
} from "@codefactory/contracts";
import { errorMessage } from "../errors";
import { advanceAccept, markPlanReady } from "./accept";
import { settleApproval, verdictHead } from "./approval";
import { codeFiles, evaluateChecks, hasTestResults, sameChecks } from "./checks";
import { CI_KICK_NUDGE, kickCi } from "./ci-kick";
import { type FactoryContext, visionOf } from "./context";
import { handleFailure } from "./failures";
import type { FactoryPr, PrEvidence } from "./github-port";
import { inheritedCi } from "./inherited-ci";
import { stopBeforeAgentTurn } from "./item-budget";
import { prDecidedOutside, readyForYou } from "./merge";
import { escalate, failItem, runAudit } from "./outcomes";
import { partChecks, sizeTuning } from "./part-checks";
import { withPartSize } from "./part-size";
import { partApproved, partPushed } from "./parts";
import { changedPaths, isUiFile, withVisionFile } from "./policy";
import { decidedPr } from "./pr-gone";
import { joinQueue, leaveQueue } from "./queue";
import {
  advanceConflicting,
  baseBranchOf,
  restoreWorktree,
  restoringWorktree,
  settleConflict,
  trackHead,
  worktreeSettled,
} from "./rebase";
import { adoptAgentPr } from "./rebuild";
import { recheckCause } from "./recheck";
import { checkRevert, isExactRevert } from "./revert";
import { ensureReviewer, reviewerStalled } from "./reviewer";
import { endStopped, stoppedOnPurpose } from "./stops";
import { mayAutoMerge } from "./trust";
import {
  auditAt,
  carryGatesOver,
  diffRuleStanding,
  gateStanding,
  recordAudit,
} from "./verify-gates";
import {
  bringToHeadForGates,
  integratorAtWork,
  resetForReview,
  reviewerToStart,
  stopWithoutWorktree,
  WORKTREE_STARTING,
  worktreeStarting,
} from "./work-worktree";

/** Evidence found per item and head commit (only what was found; misses are looked up again). */
const evidenceCache = new Map<string, PrEvidence>();

/** How often a PR that is ready for a person is read from GitHub again (new commits, CI). */
export const READY_RECHECK_MS = 5 * 60_000;

/** A read of an item's PR the loop started before its step (`loop.ts`), for that number only. */
export interface PrReadAhead {
  number: number;
  read: Promise<FactoryPr>;
}

/**
 * Whether the verification step reads the item's PR from GitHub now: not a PR that waits for a
 * person and was read less than `READY_RECHECK_MS` ago (the step returns before reading it).
 */
export function readsPrNow(ctx: FactoryContext, project: Project, item: FactoryItem): boolean {
  if (!item.pr) return false;
  if (!item.nudges.ready || mayAutoMerge(item, project.factoryLimits)) return true;
  const last = Date.parse(item.nudges.ready_checked ?? item.nudges.ready);
  return ctx.now().getTime() - last >= READY_RECHECK_MS;
}

/**
 * One verification step for an item with a PR (§10.1, Review and Merge): gather the inputs,
 * record the merge checks, start or nudge the independent reviewer, then queue it to merge
 * (auto-merge on, trusted work; `queue.ts` merges) or hand it to the user to merge, start a
 * revise round, fail or escalate.
 */
export async function advanceVerifying(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  ahead?: PrReadAhead,
): Promise<FactoryLoop> {
  if (!item.pr) return failItem(ctx, loop, item, "The item has no pull request");
  item = adoptAgentPr(ctx, project, item);
  if (!item.pr) return loop;
  // Its builder or reviewer stopped on purpose, with a reason: that call, never a failure
  // (`stops.ts`). A PR merged or closed meanwhile is settled below as usual.
  if (stoppedOnPurpose(ctx, item) && !decidedPr(ctx, item)) return endStopped(ctx, loop, item);
  // Ready and waiting for a person: the synced PR says when they merge or close it; GitHub
  // itself is asked again only every few minutes (new commits, CI, conflicts).
  if (item.nudges.ready && !mayAutoMerge(item, project.factoryLimits)) {
    const ref = ctx.github.prRef(project.id, item.pr.number);
    if (ref && (ref.state === "merged" || ref.state === "closed")) {
      prDecidedOutside(ctx, item, ref);
      return loop;
    }
    const last = Date.parse(item.nudges.ready_checked ?? item.nudges.ready);
    if (ctx.now().getTime() - last < READY_RECHECK_MS) return loop;
    const at = ctx.now().toISOString();
    ctx.store.updateItem(item.id, (i) => ({ ...i, nudges: { ...i.nudges, ready_checked: at } }));
  }
  let pr: FactoryPr;
  try {
    const own = ahead?.number === item.pr.number ? ahead : undefined;
    pr = await (own?.read ?? ctx.github.prDetails(project.id, item.pr.number));
  } catch (error) {
    ctx.store.updateItem(item.id, (i) => ({
      ...i,
      note: `Could not read the PR: ${errorMessage(error)}`,
    }));
    return loop;
  }
  if (pr.ref.state === "merged" || pr.ref.state === "closed") {
    prDecidedOutside(ctx, item, pr.ref);
    return loop;
  }
  // What it changes, for overlap-aware scheduling of the queue (`overlap.ts`).
  ctx.prFiles.set(project.id, pr.ref.number, pr.files);
  // Work over its spend cap moves on through the steps that start no agent turn (CI, the merge
  // queue, update-branch, the merge) and stops before one that would (`item-budget.ts`).
  const beforeAgentTurn = (current: FactoryItem) =>
    stopBeforeAgentTurn(ctx, project, loop, current);
  // CI that never started is started again (by its agent, or an integrator that takes the PR
  // over when the author's session is gone); its clock waits until that happened.
  if (item.nudges[CI_KICK_NUDGE]) {
    const stopped = await beforeAgentTurn(item);
    if (stopped) return stopped;
  }
  const kicking = await kickCi(ctx, project, loop, item, pr);
  item = ctx.store.item(item.id) ?? item;
  // The PR merged or closed since it was read (`prGone`): the item is finished already.
  if (item.stage !== "verifying") return loop;

  const vision = visionOf(project);
  const now = ctx.now();
  const conflicting = pr.mergeable === "conflicting";
  const builder = item.builderSessionId ? ctx.repo.find(item.builderSessionId)?.session : undefined;
  const worktree = builder?.worktreePath ?? null;
  const auditCommand = loop.tuning.auditCommand || null;
  const auditConfigured = Boolean(auditCommand && worktree);
  const headKey = `${item.id}:${pr.headSha ?? ""}`;
  // A head that only merged the default branch in keeps the results of the head before it: the
  // gates' and the audit's (they ran in the work's worktree; CI covers the new head).
  item = carryGatesOver(ctx, item, pr);
  // The audit runs in the builder's settled worktree: not once cleanup removed it, not while
  // the builder is mid-turn, and not on a head a rebase is about to replace. Until then it is
  // pending (still required before a merge), never skipped. Its result is kept on the item.
  const auditable = builder !== undefined && worktreeSettled(builder) && !conflicting;
  if (
    auditable &&
    worktree &&
    auditCommand &&
    pr.headSha &&
    !auditAt(item, pr.headSha, auditCommand)
  ) {
    const audit = await runAudit(ctx, auditCommand, worktree);
    item = recordAudit(ctx, item, pr.headSha, auditCommand, audit);
  }
  const evidence = await gatherEvidence(ctx, project, item, pr, headKey);
  // An exact revert's automated check stands in for the agent review (`revert.ts`).
  const checked = await checkRevert(ctx, project, item, pr);
  if (!checked) return loop;
  item = checked;
  // A planned feature's part: back to its builder while nothing of it is pushed (`parts.ts`).
  const unpushed = partPushed(ctx, loop, item, pr);
  if (unpushed) return unpushed;
  item = ctx.store.item(item.id) ?? item;
  // CI gets its time from when this head first appeared, not from when verification began. An
  // approval covers one head: a new head keeps it only with the same change (`approval.ts`).
  const at = now.toISOString();
  const nudgesFor = (n: FactoryItem["nudges"], review: ReviewVerdict | null) => {
    const tracked = settleConflict(trackHead(n, pr, at).nudges, pr, Boolean(review));
    return settleApproval(n, tracked, pr, review, at);
  };
  const head = trackHead(item.nudges, pr, at);
  const settled = { nudges: nudgesFor(item.nudges, item.review) };
  // The gates on the pull request (`verify-gates.ts`): the `pr` gates this head still owes
  // start in the work's worktree, and the diff rules read its lines once. An exact revert has
  // neither: it restores what was checked before.
  const exactRevert = isExactRevert(item, verdictHead(settled), pr.headSha);
  // A head pushed from outside the work's worktree: the worktree is brought to it first, while
  // its agent is between turns. A refused or failed reset stops the item for a person.
  const unreachable = await bringToHeadForGates(ctx, project, loop, item, pr, builder);
  if (unreachable) return unreachable;
  const gates = gateStanding(ctx, project, item, pr, builder, exactRevert);
  const rules = await diffRuleStanding(ctx, project, item, pr, exactRevert);
  item = rules.item;
  const audit = auditAt(item, pr.headSha, auditCommand);
  // Red CI that fails only what fails on the default branch waits for it (`inherited-ci.ts`).
  const ciInherited = await inheritedCi(ctx, project, item, pr);
  const evaluated = evaluateChecks({
    pr,
    issueTitle: item.issue?.title ?? item.title,
    review: item.review,
    approvedHead: verdictHead(settled),
    recheck: recheckCause(settled),
    reviewer: item.reviewerProvider,
    type: item.type,
    evidence: evidence.screenshots,
    testOutput: evidence.testOutput,
    audit,
    auditConfigured,
    gates: gates.inputs,
    diffRules: rules.inputs,
    ciTimedOut: !kicking && now.getTime() - Date.parse(head.since) > ctx.ciGraceMs,
    ciInherited,
    limits: project.factoryLimits,
    // A planned feature's plan is its size allowance (`part-checks.ts`).
    tuning: sizeTuning(loop.tuning, item),
    largeChange: item.largeChange ?? null,
    revert: item.source === "revert",
    areas: withVisionFile(vision.parsed.protectedAreas, project.visionPath),
    now: now.toISOString(),
  });
  // While a planned feature's parts are built, a part waits on its gates and review, not on CI.
  // Each part is held to the size limit by itself too (`part-size.ts`).
  const parted = planInProgress(item)
    ? partChecks(await withPartSize(ctx, item, pr, loop.tuning, evaluated.checks), conflicting)
    : null;
  const { checks, outcome } = parted ?? evaluated;
  let current = ctx.store.updateItem(item.id, (i) => ({
    ...i,
    pr: pr.ref,
    checks: sameChecks(i.checks, checks) ? i.checks : checks,
    nudges: nudgesFor(i.nudges, i.review),
  }));

  // Accepted: its draft pull request is marked ready (once), then it merges like any PR.
  current = await markPlanReady(ctx, project, current);
  if (parted && outcome === "pass") {
    return current.plan?.phase === "accept"
      ? advanceAccept(ctx, project, loop, current, pr)
      : partApproved(ctx, project, loop, current, pr);
  }
  if (outcome === "escalate") return escalate(ctx, loop, current, checks);
  if (outcome === "fail") {
    return handleFailure(ctx, project, loop, current, conflicting ? baseBranchOf(project) : null);
  }
  if (outcome === "pending") {
    // Merge conflicts (another merge came first): the PR's agent rebases, then CI runs again.
    // A review in progress still counts; a new one waits for the rebased head.
    if (conflicting) {
      return (
        (await beforeAgentTurn(current)) ?? advanceConflicting(ctx, project, loop, current, pr)
      );
    }
    const review = checks.find((c) => c.name === "review")?.state;
    // A reviewer is about to start: it works in the work's one worktree (`work-worktree.ts`).
    const reviewerDue = review !== "skipped" && review !== "pass" && reviewerToStart(ctx, current);
    // The audit, the gates or a reviewer need the work's worktree, and cleanup removed it: its
    // agent brings it back, once per head. No second worktree is made for the same work.
    const need =
      auditConfigured && !audit ? "audit" : gates.restore ? "gates" : reviewerDue ? "review" : null;
    if (builder?.worktreeRemovedAt && need) {
      return (
        (await beforeAgentTurn(current)) ??
        restoreWorktree(ctx, project, loop, current, builder, pr.headSha, need)
      );
    }
    // The gates come before the review: a reviewer never reads a tree a test run is writing
    // to, and a head whose gates fail goes back to its builder without a review.
    if (checks.find((c) => c.name === "gates")?.state === "pending") return loop;
    if (review === "skipped") return loop;
    // An approval that covers this head waits on CI alone; any other review takes an agent's turn.
    if (review !== "pass") {
      const stopped = await beforeAgentTurn(current);
      if (stopped) return stopped;
    }
    // An integrator is mid-turn in the work's worktree: the review waits for the head it leaves.
    if (reviewerDue && integratorAtWork(ctx, current)) {
      const note = "The review starts once the integrator's turn ends, on the head it leaves";
      if (current.note !== note) {
        ctx.store.updateItem(current.id, (i) => ({ ...i, note }), { touch: false });
      }
      return loop;
    }
    // The work's agent is still in the turn that brings its worktree back: the review starts
    // once that turn is over, as the audit and the gates do.
    if (reviewerDue && builder && restoringWorktree(current, builder, pr.headSha)) return loop;
    // The work's worktree is being created by a session whose folder isn't known yet: the
    // reviewer waits for it rather than make a second one.
    if (reviewerDue && worktreeStarting(ctx, project, current)) {
      if (current.note !== WORKTREE_STARTING) {
        const note = WORKTREE_STARTING;
        ctx.store.updateItem(current.id, (i) => ({ ...i, note }), { touch: false });
      }
      return loop;
    }
    // That folder never came: the item stops for a person, with no second worktree made.
    if (reviewerDue) {
      const stopped = stopWithoutWorktree(ctx, project, loop, current);
      if (stopped) return stopped;
    }
    // A reviewer whose environment couldn't verify the change, twice: the worktree is reset in
    // place before the next one starts. A refused or failed reset stops the item for a person.
    if (reviewerDue) {
      const held = await resetForReview(ctx, project, loop, current, pr);
      if (held) return held;
      current = ctx.store.item(current.id) ?? current;
    }
    current = await ensureReviewer(ctx, project, loop, current, vision.text, pr);
    return reviewerStalled(ctx, project, loop, current);
  }

  // Every check passed: the merge queue merges it in its turn, or a person does.
  if (!mayAutoMerge(current, project.factoryLimits) || !isFactoryMode(project.autonomyMode)) {
    current = leaveQueue(ctx, current);
    await readyForYou(ctx, project, current);
    return loop;
  }
  joinQueue(ctx, current);
  return loop;
}

/** Screenshots (UI changes) and test output (code changes), cached once found. */
async function gatherEvidence(
  ctx: FactoryContext,
  project: Project,
  item: FactoryItem,
  pr: FactoryPr,
  headKey: string,
): Promise<{ screenshots: boolean | null; testOutput: boolean | null }> {
  // A revert needs neither: its own CI is its evidence (`checks.ts`).
  const revert = item.source === "revert";
  // The same paths the checks read (a rename's old path too), or a check would wait for evidence
  // nobody looks up.
  const paths = changedPaths(pr);
  const wantScreens = !revert && paths.some(isUiFile);
  const wantTests = !revert && codeFiles(paths).length > 0 && !hasTestResults(pr.body);
  if (!wantScreens && !wantTests) return { screenshots: null, testOutput: null };
  let found = evidenceCache.get(headKey);
  if (!found || (wantScreens && !found.screenshots) || (wantTests && !found.testOutput)) {
    const looked = await ctx.github
      .evidence(project.id, pr.ref.number, item.issue?.number ?? null)
      .catch(() => null);
    if (!looked) return { screenshots: null, testOutput: null };
    found = looked;
    if (found.screenshots || found.testOutput) evidenceCache.set(headKey, found);
  }
  return {
    screenshots: wantScreens ? found.screenshots : null,
    testOutput: wantTests ? found.testOutput : false,
  };
}
