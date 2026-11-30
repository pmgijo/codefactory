import {
  type GithubPr,
  isActiveSession,
  type PrGateRecord,
  type PrGateState,
  type Project,
  type ProviderInfo,
  type ReviewSessionRequest,
  type Session,
  sessionReviewOn,
  type TurnTier,
} from "@codefactory/contracts";
import { errorMessage, ServiceError } from "../errors";
import { isFactorySession } from "../factory/starter";
import { projectTiers, startedOn, stepModel } from "../factory/tier-choice";
import type { SessionRepo } from "../sessions/repo";
import type { ReviewOrigin } from "../sessions/review";
import type { PrGateStore } from "./store";

/**
 * The review CodeFactory starts by itself for a session's pull request (§9 Reviewing a session,
 * By default): one per pull request, once its gates passed on the head, or at once when the
 * session's Checks switch is off. It runs in the session's own folder, so the session waits.
 */

export interface AutoReviewDeps {
  records: PrGateStore;
  repo: SessionRepo;
  /** The providers the session's runner offers. */
  providers: (sessionId: string) => ProviderInfo[];
  /** Whether new work can start on the provider now (installed, signed in, not at its limit). */
  runnable: (provider: string) => boolean;
  /** Start the review (`SessionService.review`). */
  review: (
    sessionId: string,
    req: ReviewSessionRequest,
    origin: ReviewOrigin,
  ) => Promise<{ sessionId: string }>;
  /** Stop a review whose head moved (`SessionService.stop`). */
  stop: (sessionId: string) => Promise<unknown>;
  now: () => Date;
  log?: (message: string) => void;
}

/**
 * Whether this session's pull request gets the default review: a session outside the factory
 * (the factory reviews its own work), not itself a review, that can change code, in a project
 * where the default review is on.
 */
export function reviewedByDefault(session: Session, project: Project): boolean {
  if (session.role !== "agent" || isFactorySession(session)) return false;
  if (session.forkedFrom?.kind === "review" || session.autonomy === "read_only") return false;
  return sessionReviewOn(project);
}

/**
 * The provider a default review runs on, by the rule the UI uses: the first other provider
 * that can run now and enforces read-only, else the session's own when it does. Never chosen
 * by name. Null when none can review now.
 */
export function reviewerFor(
  session: Pick<Session, "provider">,
  providers: readonly ProviderInfo[],
  runnable: (provider: string) => boolean,
): string | null {
  const able = providers.filter((p) => p.capabilities.readOnly && runnable(p.id));
  const other = able.find((p) => p.id !== session.provider);
  return other?.id ?? able.find((p) => p.id === session.provider)?.id ?? null;
}

/** Where a default review runs, and what to record about the tier that decided it. */
export interface ReviewerPick {
  provider: string;
  model: string | null;
  /** Set when the project's `strong` tier was in play (`UserInput.tier`); absent otherwise. */
  tier?: TurnTier;
}

/**
 * The default review's provider and model (§15.4): the project's `strong` tier when one is set,
 * on and its provider can review now (it enforces read-only and can run), else `reviewerFor`'s
 * choice with no model, as before tiers. A person's session never takes part: only this review,
 * which CodeFactory starts as a session of its own, follows the tier. When the tier's provider
 * can't review now the turn records `unset`, because the tier didn't decide where it ran.
 */
export function reviewerPick(
  session: Pick<Session, "provider">,
  project: Pick<Project, "tiers">,
  providers: readonly ProviderInfo[],
  runnable: (provider: string) => boolean,
): ReviewerPick | null {
  const picked = stepModel("review", projectTiers(project));
  const set = picked.model;
  const usable =
    set !== null &&
    providers.some((p) => p.id === set.provider && p.capabilities.readOnly) &&
    runnable(set.provider);
  if (set && usable) {
    const wanted = { provider: set.provider, model: set.model };
    return {
      provider: set.provider,
      model: set.model,
      tier: startedOn(picked, wanted, wanted),
    };
  }
  const provider = reviewerFor(session, providers, runnable);
  if (!provider) return null;
  if (!set) return { provider, model: null };
  return {
    provider,
    model: null,
    tier: startedOn(
      picked,
      { provider: set.provider, model: set.model },
      { provider, model: null },
    ),
  };
}

/** Refusals after which the same start is worth trying again on a later pass. */
const LATER = new Set(["turn_running", "source_changed", "review_running", "not_started"]);

export class AutoReview {
  constructor(private readonly deps: AutoReviewDeps) {}

  /**
   * The pull request's head moved: a default review still running on an older head is marked
   * stale and stopped, and the record forgets it, so the new head gets one. A review that has
   * finished stays the pull request's one review.
   */
  async retireStale(pr: GithubPr, head: string): Promise<void> {
    const record = this.deps.records.find(pr.projectId, pr.number);
    const on = record?.review;
    if (!on || on.head === head) return;
    const review = this.deps.repo.find(on.sessionId)?.session;
    if (!review || !isActiveSession(review)) return;
    const at = this.deps.now().toISOString();
    this.deps.repo.update(review.id, (s) =>
      s.forkedFrom ? { ...s, forkedFrom: { ...s.forkedFrom, staleAt: at } } : s,
    );
    this.deps.records.update(pr.projectId, pr.number, (r) => ({ ...r, review: null }));
    await this.deps
      .stop(review.id)
      .catch((error: unknown) =>
        this.deps.log?.(`review of #${pr.number}: stopping the stale one: ${errorMessage(error)}`),
      );
    this.deps.log?.(`review of #${pr.number}: head moved to ${head.slice(0, 7)}; it starts again`);
  }

  /**
   * Start the pull request's default review when it is due: none on record yet, and the gates
   * `passed` on the head, or are `off`. True when one was started.
   */
  async startWhenDue(
    pr: GithubPr,
    project: Project,
    session: Session,
    head: string,
    gates: PrGateState,
    record: PrGateRecord | undefined,
  ): Promise<boolean> {
    if (record?.review || (gates !== "passed" && gates !== "off")) return false;
    if (!reviewedByDefault(session, project) || session.status !== "idle") return false;
    const pick = reviewerPick(
      session,
      project,
      this.deps.providers(session.id),
      this.deps.runnable,
    );
    if (!pick) return false;
    try {
      const started = await this.deps.review(
        session.id,
        { provider: pick.provider, ...(pick.model ? { model: pick.model } : {}) },
        { auto: true, prHead: head, ...(pick.tier ? { tier: pick.tier } : {}) },
      );
      const review = { sessionId: started.sessionId, head, at: this.deps.now().toISOString() };
      this.deps.records.update(pr.projectId, pr.number, (r) => ({ ...r, review }));
      return true;
    } catch (error) {
      const code = error instanceof ServiceError ? error.code : null;
      // Not now (a turn, a review already there): the next pass tries again. Anything else is
      // logged, and tried again too: a provider that can't review now may be able to later.
      if (!code || !LATER.has(code)) {
        this.deps.log?.(`review of #${pr.number}: not started: ${errorMessage(error)}`);
      }
      return false;
    }
  }
}
