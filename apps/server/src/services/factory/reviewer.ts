import {
  type FactoryItem,
  type FactoryLoop,
  holdoutApplies,
  type Project,
  type Session,
} from "@codefactory/contracts";
import { withAskedHead } from "./approval";
import { type ProviderCause, unavailableText } from "./availability";
import { letGoReviewer } from "./cleanup";
import type { FactoryContext } from "./context";
import { failReview } from "./failures";
import type { FactoryPr } from "./github-port";
import { stoppedSinceNudge } from "./idle";
import { awaitingStart, awaitingStartNote } from "./late-start";
import { briefLessons } from "./lessons";
import { failItem } from "./outcomes";
import { REVIEWER_NUDGE, reReviewPrompt } from "./prompts";
import { holdoutReReview, holdoutReviewBlock } from "./prompts-holdout";
import { recheckPrompt } from "./prompts-integration";
import {
  MAX_PROVIDER_RESTARTS,
  providerFailure,
  providerRestarts,
  providerWide,
  skipProvider,
  skippedProviders,
} from "./provider-failure";
import { baseBranchOf } from "./rebase";
import {
  recheckCause,
  recheckOf,
  recheckSent,
  recheckSentFor,
  recheckWhy,
  withoutRecheckRequest,
} from "./recheck";
import { environmentStrikes, replaceBlockedReviewer } from "./review-environment";
import { pickReviewer, type ReviewerChoice, type ReviewerWait } from "./reviewer-choice";
import { nonMaterialReviewNote } from "./scout-material";
import { isBusy } from "./sessions";
import { claimSlot, reviewTier } from "./slots";
import { startedOn, stepModel, tuningTiers } from "./tier-choice";
import { mayAutoMerge } from "./trust";
import { workPlace } from "./work-worktree";
import { worktreeHeldBy } from "./worktree-owner";

/**
 * The independent reviewer (§10.1, Review): started on another provider when one is
 * available, asked to look again after a revise round, and asked to re-check only a conflict
 * resolution an agent made after it approved. A reviewer session that can't take messages any
 * more is replaced by a fresh one, which gets the same scoped job (the earlier verdict stays).
 */

const ENDED = new Set(["idle", "interrupted", "completed", "failed", "stopped"]);

/** A reviewer session that started, and whether it created the work's worktree. */
interface StartedReviewer {
  sessionId: string;
  provider: string;
  note: string | null;
  created: boolean;
}

/** Times a reviewer session that died is replaced before the item fails (infrastructure). */
const MAX_REVIEWER_RESTARTS = 3;

/**
 * Where the item's next review runs: the settings' reviewer among the providers available now
 * (and not skipped for this item after a provider failure), or its fallback, or waiting.
 */
function chooseReviewer(
  ctx: FactoryContext,
  loop: FactoryLoop,
  item: FactoryItem,
): ReviewerChoice | ReviewerWait {
  const skipped = skippedProviders(item, ctx.now());
  const builder = item.builderSessionId ? ctx.repo.find(item.builderSessionId)?.session : undefined;
  // The review step's tier (strong), when the factory set one, stands in for the reviewer
  // setting; unset, the setting of today stands (§15.4).
  const strong = stepModel("review", tuningTiers(loop.tuning)).model;
  const tuning = strong
    ? { ...loop.tuning, reviewerProvider: strong.provider, reviewerModel: strong.model }
    : loop.tuning;
  return pickReviewer({
    author: {
      provider: item.builderProvider ?? builder?.provider ?? null,
      model: builder?.model ?? null,
    },
    tuning,
    available: ctx.sessions.providers().filter((p) => !skipped.some((s) => s.provider === p)),
    unavailable: [...ctx.sessions.unavailable(), ...skipped],
    name: (id) => ctx.sessions.displayName(id),
  });
}

/** Start a reviewer session for the item (the whole review, or the brief given). */
export async function startReviewer(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  vision: string,
  pr: FactoryPr,
  text?: string,
): Promise<StartedReviewer | { status: string } | { waiting: string }> {
  const choice = chooseReviewer(ctx, loop, item);
  if (choice.wait) return { waiting: choice.note };
  // Recorded only when the factory set the review tier, and `chosen` only if the turn got it.
  const picked = stepModel("review", tuningTiers(loop.tuning));
  const tier = picked.model
    ? startedOn(picked, { provider: picked.model.provider, model: picked.model.model }, choice)
    : undefined;
  // In the work's one worktree (`work-worktree.ts`): the one on disk, or, when the work has
  // none yet, one this reviewer creates on the PR's branch.
  const place = workPlace(ctx, project, item, pr);
  const res = await ctx.sessions.startReviewer(
    item,
    vision,
    choice,
    // Scout work in a factory that builds only non-material changes: the reviewer checks it is.
    [choice.note, nonMaterialReviewNote(item, loop)].filter(Boolean).join(" ") || null,
    place,
    mayAutoMerge(item, project.factoryLimits),
    text,
    text ? undefined : await briefLessons(ctx, item),
    tier,
    // A whole review only: a re-check of a conflict resolution brings its own brief.
    !text && loop.tuning.holdoutChecks && holdoutApplies(item)
      ? holdoutReviewBlock(item)
      : undefined,
  );
  if (res.status !== "started") return { status: res.status };
  return {
    sessionId: res.sessionId,
    provider: choice.provider,
    note: choice.note,
    created: "create" in place,
  };
}

/**
 * The item with a newly started reviewer session. A nudge for its verdict was sent to the
 * session it replaces (one that died, was stopped, or whose provider failed), so it goes with
 * that session: the new reviewer is reminded once itself before its review can fail. A
 * reviewer it takes over from directly (a failed one, for a re-check) is let go as an earlier
 * session, which the loop archives now that it is replaced (#411).
 */
export function withReviewer(item: FactoryItem, res: StartedReviewer, at: string): FactoryItem {
  const { reviewer: _nudged, ...nudges } = item.nudges;
  return {
    ...item,
    ...letGoReviewer(item),
    reviewerSessionId: res.sessionId,
    reviewerProvider: res.provider,
    reviewerNote: res.note,
    nudges,
    // It creates the work's worktree (the work had none): recorded now, though its folder is
    // known only once it has started, so later agents find it through this session.
    worktree: res.created ? worktreeHeldBy(res.sessionId, at) : item.worktree,
  };
}

/**
 * A slot for the item's review, ahead of fixes, rebases and builds once its CI passed
 * (`slots.ts`). `wake` is the reviewer session a message wakes, when it is between turns; a
 * message to one mid-turn waits behind that turn and needs no slot.
 */
export function reviewSlot(
  ctx: FactoryContext,
  project: Project,
  item: FactoryItem,
  wake?: Session,
): boolean {
  if (wake && isBusy(wake)) return true;
  return claimSlot(ctx, project, reviewTier(item.checks), `review:${item.id}`, { wake: wake?.id });
}

/**
 * Start the independent reviewer (another provider when possible), ask it to look again, or
 * ask it to re-check only a conflict resolution an agent made since it approved.
 */
export async function ensureReviewer(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  vision: string,
  pr: FactoryPr,
): Promise<FactoryItem> {
  const old = recheckOf(item);
  if (item.review && old) return requestRecheck(ctx, project, loop, item, vision, pr, old);
  if (item.review) return item;
  if (item.reviewerSessionId) {
    if (!item.nudges.rereview_pending) return item;
    const reviewer = ctx.repo.find(item.reviewerSessionId)?.session;
    if (!reviewSlot(ctx, project, item, reviewer)) {
      return ctx.store.updateItem(
        item.id,
        (i) => ({ ...i, note: "Waiting for a free agent for the re-review" }),
        { touch: false },
      );
    }
    await ctx.sessions.message(
      item.reviewerSessionId,
      loop.tuning.holdoutChecks && holdoutApplies(item)
        ? `${reReviewPrompt(item)}\n\n${holdoutReReview(item)}`
        : reReviewPrompt(item),
    );
    return ctx.store.updateItem(item.id, (i) => {
      const { rereview_pending: _p, ...rest } = i.nudges;
      const at = ctx.now().toISOString();
      return { ...i, nudges: withAskedHead({ ...rest, rereview_sent: at }, pr.headSha, at) };
    });
  }
  if (!reviewSlot(ctx, project, item)) {
    return ctx.store.updateItem(item.id, (i) => ({
      ...i,
      note: "Waiting for a free agent for the review",
    }));
  }
  const res = await startReviewer(ctx, project, loop, item, vision, pr);
  if ("waiting" in res) return ctx.store.updateItem(item.id, (i) => ({ ...i, note: res.waiting }));
  if ("status" in res) {
    return ctx.store.updateItem(item.id, (i) => ({
      ...i,
      note: `Review not started (${res.status})`,
    }));
  }
  return ctx.store.updateItem(item.id, (i) => {
    const started = ctx.now().toISOString();
    const next = withReviewer(i, res, started);
    const nudges = withAskedHead(next.nudges, pr.headSha, started);
    return { ...next, note: null, nudges };
  });
}

/**
 * The PR's head moved after the reviewer approved (an agent resolved conflicts, or new commits
 * came): the reviewer re-checks only what changed since the approved head (`git range-diff`).
 * When the reviewer session can't take the message any more, a fresh reviewer does that same
 * re-check, told what was approved; the earlier verdict stands if it approves. One request at a
 * time, recorded with the head it is about: its verdict answers for that head, and a newer one
 * is asked about once it is in.
 */
async function requestRecheck(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  vision: string,
  pr: FactoryPr,
  oldHead: string,
): Promise<FactoryItem> {
  if (recheckSentFor(item) !== null) return item;
  const newHead = pr.headSha ?? "HEAD";
  const at = ctx.now().toISOString();
  const sent = withAskedHead(recheckSent(pr.headSha, at), pr.headSha, at);
  const base = baseBranchOf(project);
  const cause = recheckCause(item) ?? "conflicts";
  const why = recheckWhy(cause, oldHead, pr.headSha);
  const commits = cause === "commits";
  const job = commits ? "re-review them" : "re-check the resolution";
  const prompt = (fresh: boolean) => recheckPrompt(item, oldHead, newHead, base, fresh, cause);
  const reviewer = item.reviewerSessionId
    ? ctx.repo.find(item.reviewerSessionId)?.session
    : undefined;
  if (reviewer && reviewer.status !== "failed" && !reviewer.archivedAt) {
    if (!reviewSlot(ctx, project, item, reviewer)) {
      const note = `${why}: waiting for a free agent to ${job}`;
      return ctx.store.updateItem(item.id, (i) => ({ ...i, note }), { touch: false });
    }
    await ctx.sessions.message(reviewer.id, prompt(false));
    return ctx.store.updateItem(item.id, (i) => {
      const { reviewer: _nudged, ...nudges } = i.nudges;
      return {
        ...i,
        note: `${why}: ${commits ? "re-review running" : "the reviewer re-checks the conflict resolution"}`,
        nudges: { ...nudges, ...sent },
      };
    });
  }
  if (!reviewSlot(ctx, project, item)) {
    return ctx.store.updateItem(item.id, (i) => ({
      ...i,
      note: `${why}: waiting for a free agent to ${job}`,
    }));
  }
  const res = await startReviewer(ctx, project, loop, item, vision, pr, prompt(true));
  if ("waiting" in res) {
    return ctx.store.updateItem(item.id, (i) => ({
      ...i,
      note: `${why}: ${res.waiting.replace(/^Waiting/, "waiting")}`,
    }));
  }
  if ("status" in res) {
    return ctx.store.updateItem(item.id, (i) => ({
      ...i,
      note: `${commits ? "Re-review of the new commits" : "Re-check of the conflict resolution"} not started (${res.status})`,
    }));
  }
  return ctx.store.updateItem(item.id, (i) => {
    const next = withReviewer(i, res, at);
    return {
      ...next,
      note: `${why}: a fresh reviewer ${commits ? "re-reviews them" : "re-checks the conflict resolution"}`,
      nudges: { ...next.nudges, ...sent },
    };
  });
}

/**
 * While checks are pending: nudge a reviewer that ended its turn without a verdict (or without
 * its re-check), and fail the review once it ends again without one and stays idle past the
 * grace period. A reviewer session that died is replaced, up to `MAX_REVIEWER_RESTARTS` times;
 * a pending re-check stays a re-check for the replacement, and the replacement gets its own
 * nudge (`withReviewer`). One whose start the runner didn't answer is waited for a while first,
 * since it may have started (`late-start.ts`), and is then replaced like one that died.
 */
export async function reviewerStalled(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
): Promise<FactoryLoop> {
  const rechecking = Boolean(item.review && recheckOf(item) && recheckSentFor(item) !== null);
  if ((item.review && !rechecking) || !item.reviewerSessionId || item.nudges.rereview_pending)
    return loop;
  const s = ctx.repo.find(item.reviewerSessionId)?.session;
  if (!s || !ENDED.has(s.status)) return loop;
  // The runner didn't answer its start: it may have started all the same (`late-start.ts`).
  const until = awaitingStart(ctx, s);
  if (until) {
    const note = awaitingStartNote("reviewer", until);
    if (item.note !== note)
      ctx.store.updateItem(item.id, (i) => ({ ...i, note }), { touch: false });
    return loop;
  }
  // Failover is reloading its gateway key: it continues by itself (`AgentFailover`).
  if (s.status === "failed" && ctx.sessions.failoverBusy(s.id)) return loop;
  const cause =
    providerRestarts(item) < MAX_PROVIDER_RESTARTS ? providerFailure(ctx.repo, ctx.inbox, s) : null;
  if (cause) return reviewerProviderFailed(ctx, loop, item, s, cause);
  if (s.status === "failed") return reviewerDied(ctx, loop, item);
  if (s.status === "stopped") {
    if (item.nudges.reviewer_restarted)
      return failReview(ctx, project, loop, item, "The reviewer session stopped");
    ctx.store.updateItem(item.id, (i) => ({
      ...i,
      // An earlier session now, archived by the loop (`cleanup.ts`) even from its own worktree.
      ...letGoReviewer(i),
      nudges: { ...withoutRecheckRequest(i.nudges), reviewer_restarted: ctx.now().toISOString() },
    }));
    return loop;
  }
  const nudged = item.nudges.reviewer;
  if (!nudged) {
    const at = ctx.now().toISOString();
    ctx.store.updateItem(item.id, (i) => ({ ...i, nudges: { ...i.nudges, reviewer: at } }));
    await ctx.sessions.message(s.id, REVIEWER_NUDGE);
    return loop;
  }
  if (stoppedSinceNudge(s, nudged, ctx.now(), loop.tuning)) {
    // Its environment had already kept it from verifying the change: no revise round for that.
    if (environmentStrikes(item) > 0) {
      return replaceBlockedReviewer(
        ctx,
        loop,
        item,
        "ended without a verdict after its local environment couldn't verify the change",
      );
    }
    return failReview(ctx, project, loop, item, "The reviewer ended without a verdict");
  }
  return loop;
}

/**
 * The reviewer failed because of its provider (usage limit, sign-in, a CLI too old, never
 * started), not the work: a fresh reviewer starts on the fallback, never the same provider, and
 * the failure uses neither a revise round nor the reviewer's restarts. A usage limit, sign-in
 * problem or CLI too old also keeps other factory work off that provider for a while. Its
 * session, which may be waiting to retry after the limit resets, is stopped.
 */
async function reviewerProviderFailed(
  ctx: FactoryContext,
  loop: FactoryLoop,
  item: FactoryItem,
  s: Session,
  cause: ProviderCause,
): Promise<FactoryLoop> {
  if (providerWide(cause)) ctx.sessions.providerFailed(s.provider, cause);
  if (s.status === "idle") await ctx.sessions.stop(s.id);
  const name = ctx.sessions.displayName(s.provider);
  ctx.log?.(`factory: ${item.id}: reviewer on ${s.provider} failed (${cause.reason})`);
  ctx.store.updateItem(item.id, (i) => ({
    ...i,
    // Archived once a fresh reviewer has started (`cleanup.ts`); until then the note says why.
    ...letGoReviewer(i),
    // Shown again with the fresh reviewer's provider, not the one that failed.
    reviewerProvider: null,
    note: `The reviewer stopped: ${unavailableText(name, cause)}. A fresh reviewer starts on an available provider.`,
    nudges: skipProvider(withoutRecheckRequest(i.nudges), s.provider, cause.until, ctx.now()),
  }));
  return loop;
}

/**
 * The reviewer session died (an error, not a verdict): a fresh reviewer takes over, without a
 * revise round, with the same job (a pending re-check stays a re-check, the earlier verdict
 * stays). After `MAX_REVIEWER_RESTARTS` the item fails as an infrastructure failure.
 */
function reviewerDied(ctx: FactoryContext, loop: FactoryLoop, item: FactoryItem): FactoryLoop {
  let n = 0;
  while (item.nudges[`reviewer_failed_${n + 1}`]) n++;
  if (n >= MAX_REVIEWER_RESTARTS) {
    return failItem(ctx, loop, item, `The reviewer session failed ${n + 1} times`, {
      kind: "infrastructure",
    });
  }
  const at = ctx.now().toISOString();
  ctx.store.updateItem(item.id, (i) => ({
    ...i,
    // Archived once a fresh reviewer has started (`cleanup.ts`).
    ...letGoReviewer(i),
    reviewerProvider: null,
    nudges: { ...withoutRecheckRequest(i.nudges), [`reviewer_failed_${n + 1}`]: at },
  }));
  return loop;
}
