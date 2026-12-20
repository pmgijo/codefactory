import {
  type DiscoveryArea,
  type FactoryItem,
  isActiveSession,
  type ModelInfo,
  type Project,
  type Session,
  StartSessionRequest,
  type StartSessionRequestInit,
  type StartSessionResponse,
  type TurnTier,
} from "@codefactory/contracts";
import { errorMessage, ServiceError } from "../errors";
import type { RunnerPort } from "../runner-port";
import type { SessionRepo } from "../sessions/repo";
import type { SessionService } from "../sessions/session-service";
import { type AgentChoice, supportedEffort } from "./agent-choice";
import type {
  ProviderAvailability,
  ProviderAvailabilityDeps,
  ProviderCause,
  ProviderRunnable,
  Unavailable,
} from "./availability";
import { type BriefLessons, NO_LESSONS } from "./prompts";
import {
  brief,
  builderStart,
  INTEGRATE_WORK_KEY_PREFIX,
  integratorStart,
  LENS_WORK_KEY_PREFIX,
  lensStart,
  REVIEW_WORK_KEY_PREFIX,
  revertStart,
  reviewerStart,
  SCOUT_WORK_KEY,
  type StartOn,
  scoutStart,
  type WorkPlace,
} from "./session-starts";
import { FACTORY_STARTER, isFactorySession } from "./starter";

export {
  FACTORY_STARTER,
  INTEGRATE_WORK_KEY_PREFIX,
  isFactorySession,
  LENS_WORK_KEY_PREFIX,
  REVIEW_WORK_KEY_PREFIX,
  SCOUT_WORK_KEY,
  type WorkPlace,
};

/** A provider the runner offers, as a choice for new work (`FactorySessions.choices`). */
export interface ProviderChoice extends ProviderRunnable {
  id: string;
  /** Its name for people ("Gemini CLI"). */
  name: string;
  /** False while providers haven't been detected yet, so `runnable` isn't known to be true. */
  checked: boolean;
}

/**
 * Statuses of sessions the kill switch skips: only ones that ended. Any other session may still
 * have an agent process, a failed one included: a failed turn leaves its process running with
 * its MCP token, for the next message.
 */
const ENDED_STATUSES: ReadonlySet<string> = new Set(["stopped", "completed"]);

/** Whether a session is busy with a turn (or about to start one). */
export function isBusy(s: Session): boolean {
  return isActiveSession(s);
}

/**
 * Whether the session never ran a turn: its start failed before the provider saw its first input
 * (the runner left `session.start` unanswered, the workspace was never prepared, or the provider
 * refused to open it). A builder's brief is only that input, so such a builder has nothing to
 * carry on and nothing that ties its work to its provider (`recover.ts`, `provider-wait.ts`).
 */
export function neverRanTurn(repo: Pick<SessionRepo, "turnCount">, s: Session): boolean {
  return repo.turnCount(s.id) === 0;
}

export interface FactorySessionsDeps {
  sessions: SessionService;
  repo: SessionRepo;
  runner: RunnerPort;
  availability: ProviderAvailability;
  /** Provider failover (the switch "Switch provider automatically when a limit is hit"). */
  failover?: FactoryFailover;
  log?: (message: string) => void;
}

/**
 * What the factory uses of provider failover (`AgentFailover`, `ProviderHealth`): with the switch
 * on, work held by a provider that can't run moves to one that can instead of waiting for it,
 * and a provider backed off for its sign-in is checked (zero-token) so it comes back once fixed.
 */
export interface FactoryFailover {
  /** Whether the switch is on. */
  enabled(): boolean;
  /** Failover is reloading this session's gateway key: the session continues by itself. */
  busy(sessionId: string): boolean;
  /** A factory session on `provider` failed to sign in: check it until it works again. */
  signinFailed(provider: string, message: string): void;
  /** Where usage limits are kept, as for agent sessions, switch on or off. */
  limits?: ProviderAvailabilityDeps["limits"];
}

/** Starts and stops the factory's agent sessions through the normal session service (§8.2). */
export class FactorySessions {
  constructor(private readonly deps: FactorySessionsDeps) {}

  /** Factory sessions of a project, newest first. */
  list(projectId: string): Session[] {
    return this.deps.repo.list({ projectId, role: "agent" }).filter(isFactorySession);
  }

  /**
   * Factory sessions holding a slot (`maxConcurrentSessions`) right now: working or about to
   * (`isActiveSession`), leaving out `except` (a session's own slot).
   */
  activeCount(projectId: string, except?: string): number {
    return this.list(projectId).filter((s) => s.id !== except && isActiveSession(s)).length;
  }

  /**
   * Providers the runner offers whose sessions get CodeFactory's tools (`capabilities.mcp`):
   * without them a factory session can't hand in its result. The Fake provider only when
   * nothing else is there.
   */
  registered(): string[] {
    const offered = this.deps.runner.providers();
    const ids = offered.map((p) => p.id);
    const real = offered
      .filter((p) => p.id !== "fake" && p.capabilities?.mcp !== false)
      .map((p) => p.id);
    return real.length > 0 ? real : ids;
  }

  /**
   * Providers new factory sessions may use: offered by the runner, installed, signed in and not
   * at a usage limit (see `ProviderAvailability`).
   */
  providers(): string[] {
    return this.registered().filter((id) => !this.deps.availability.unavailable(id));
  }

  /** Registered providers that can't take new work, and why. */
  unavailable(): Array<{ provider: string } & Unavailable> {
    return this.registered().flatMap((provider) => {
      const u = this.deps.availability.unavailable(provider);
      return u ? [{ provider, ...u }] : [];
    });
  }

  /**
   * Whether new work can start on `provider` now and, if not, why and the fix (see
   * `ProviderAvailability.runnable`). A provider the runner doesn't offer can't run either.
   * Starts a background detection when the last one is old; never waits for it.
   */
  runnable(provider: string, opts: { ignoreFailures?: boolean } = {}): ProviderRunnable {
    this.deps.availability.refresh();
    const name = this.displayName(provider);
    const offered = this.deps.runner.providers().find((p) => p.id === provider);
    if (!offered || !this.registered().includes(provider)) {
      const reason = offered
        ? "unable to give its sessions CodeFactory's tools"
        : "not offered by the runner";
      return {
        runnable: false,
        reason,
        until: null,
        detail: null,
        fix: null,
        message: `${name} is ${reason}`,
      };
    }
    return this.deps.availability.runnable(provider, name, opts);
  }

  /**
   * Every provider the runner offers, with whether new work can start on it now and why not
   * (`runnable`). `checked` is false while no detection has answered yet: then a provider that
   * looks runnable only hasn't been looked at.
   */
  async choices(): Promise<ProviderChoice[]> {
    const checked = await this.deps.availability.ensureDetected();
    return this.deps.runner.providers().map((p) => ({
      id: p.id,
      name: p.displayName,
      checked,
      ...this.deps.availability.runnable(p.id, p.displayName),
    }));
  }

  /**
   * Whether a person's action (Retry) can run on `provider` now. The factory's back-off after its
   * own sessions failed there doesn't apply, and before refusing, providers are detected again
   * and waited for, so a CLI just signed in or updated isn't refused from an old detection. A
   * person retrying on the provider also ends the factory's sign-in back-off there: they may
   * have just signed in (the next failure backs it off again).
   */
  async runnableNow(provider: string): Promise<ProviderRunnable> {
    this.deps.availability.recheck(provider);
    const cached = this.runnable(provider, { ignoreFailures: true });
    if (cached.runnable) return cached;
    await this.deps.availability.detectNow();
    return this.runnable(provider, { ignoreFailures: true });
  }

  /** The models a provider lists (aliases with the full ids they run), from the runner. */
  models(provider: string): ModelInfo[] {
    return this.deps.runner.providers().find((p) => p.id === provider)?.models ?? [];
  }

  /** The provider's name for notes ("Codex"), from the runner's provider list. */
  displayName(id: string): string {
    return this.deps.runner.providers().find((p) => p.id === id)?.displayName ?? id;
  }

  /** Detect providers again in the background when the last detection is old (never waits). */
  refreshAvailability(): void {
    this.deps.availability.refresh();
  }

  /**
   * A factory session failed because of its provider: new work skips it for a while, or until
   * its login changes after a sign-in failure. With `failedAt`, a failure from before the factory
   * last learned something about the provider (it backed it off, a person asked to check it
   * again, a new login) changes nothing: it was acted on already, or the provider is fixed since.
   */
  providerFailed(provider: string, cause: ProviderCause, failedAt?: string): void {
    if (failedAt && this.deps.availability.changedSince(provider, failedAt)) return;
    this.deps.availability.markFailed(provider, cause.reason, cause.until, cause.signin);
    if (cause.signin) this.deps.failover?.signinFailed(provider, cause.reason);
  }

  /**
   * Whether work held by a provider that can't run moves to another one instead of waiting for
   * it: with the failover switch on, outside projects whose sessions run in containers (only a
   * provider that reaches its model through the gateway runs there, so another may not start).
   */
  switchesProvider(project: Pick<Project, "execution">): boolean {
    return (this.deps.failover?.enabled() ?? false) && project.execution.backend !== "docker";
  }

  /** Failover is reloading the session's gateway key; it continues by itself. */
  failoverBusy(sessionId: string): boolean {
    return this.deps.failover?.busy(sessionId) ?? false;
  }

  /** `provider` works again (failover's checks passed): new work may use it at once. */
  providerWorks(provider: string): void {
    this.deps.availability.recheck(provider);
  }

  /**
   * A person asks the factory to check now: providers backed off after a sign-in failure are
   * tried again (they may have just signed in), and providers are detected again in the
   * background.
   */
  recheckProviders(): void {
    this.deps.availability.recheck();
  }

  /** Stop one session; failures are only logged. */
  async stop(sessionId: string): Promise<void> {
    try {
      await this.deps.sessions.stop(sessionId);
    } catch (error) {
      this.deps.log?.(`factory: stop ${sessionId}: ${errorMessage(error)}`);
    }
  }

  /**
   * A long-lived session the scout uses round after round, if it can take another message:
   * it exists, isn't archived and didn't fail.
   */
  reusable(sessionId: string | null | undefined): Session | undefined {
    if (!sessionId) return undefined;
    const s = this.deps.repo.find(sessionId)?.session;
    if (!s || s.status === "failed" || s.archivedAt) return undefined;
    return s;
  }

  /**
   * Start the dark factory's scout with its first round's brief, on `agent`'s provider and model
   * (`scoutProvider`/`scoutModel`, `agent-choice.ts`; `auto`: the project's or role's default).
   */
  startScout(projectId: string, text: string, agent: AgentChoice): Promise<StartSessionResponse> {
    return this.start(scoutStart(projectId, text, agent));
  }

  /** Start one of the scout's area reviewers (long-lived, one per review area), as the scout. */
  startLens(
    projectId: string,
    area: DiscoveryArea,
    text: string,
    agent: AgentChoice,
  ): Promise<StartSessionResponse> {
    return this.start(lensStart(projectId, area, text, agent));
  }

  startBuilder(
    item: FactoryItem,
    vision: string,
    /** The provider, model and effort to start on (`agent-choice.ts`). */
    agent: StartOn,
    /** The project's lessons for its brief (`lessons.ts`). */
    lessons: BriefLessons = NO_LESSONS,
    /** The step's tier and where it started (`UserInput.tier`). */
    tier?: TurnTier,
  ): Promise<StartSessionResponse> {
    return this.start(builderStart(item, vision, agent, lessons, tier));
  }

  /** Start the item's reviewer in the work's one worktree (`reviewerStart`). */
  startReviewer(
    item: FactoryItem,
    vision: string,
    reviewer: StartOn,
    note: string | null,
    /** Where it works; null for a review with no pull request to place it by (a new worktree). */
    place: WorkPlace | null,
    autoMerge: boolean,
    /** A brief of its own instead of the whole review (a conflict resolution's re-check). */
    text?: string,
    /** The project's lessons for the whole review's brief (`lessons.ts`). */
    lessons: BriefLessons = NO_LESSONS,
    /** The review step's tier and where it ran (`UserInput.tier`). */
    tier?: TurnTier,
    /** The holdout checks' instructions, while the project has them on (`prompts-holdout.ts`). */
    holdout?: string,
  ): Promise<StartSessionResponse> {
    return this.start(
      reviewerStart(item, place, {
        vision,
        reviewer,
        note,
        autoMerge,
        text,
        lessons,
        tier,
        holdout,
      }),
    );
  }

  /**
   * Start an integrator that takes the item's pull request over (`integratorStart`), on
   * `agent`'s provider and model (chosen as the item's builder is, with fallback, `rebase.ts`).
   */
  startIntegrator(
    item: FactoryItem,
    pr: { number: number; headBranch: string },
    text: string,
    agent: AgentChoice,
    place: WorkPlace,
  ): Promise<StartSessionResponse> {
    return this.start(integratorStart(item, pr, text, agent, place));
  }

  /**
   * Start the agent writing an automatic revert, on `agent`'s provider and model (chosen as a
   * bug's builder is, with fallback, `revert-start.ts`).
   */
  startRevert(
    projectId: string,
    merge: { sha: string; prNumber: number; title: string },
    agent: AgentChoice,
  ): Promise<StartSessionResponse> {
    return this.start(revertStart(projectId, merge, agent));
  }

  /** Send a follow-up to a session (queued behind a running turn). */
  async message(sessionId: string, text: string, tier?: TurnTier): Promise<void> {
    await this.deps.sessions.send(
      sessionId,
      { input: brief(text, tier), whenBusy: "queue" },
      "factory",
    );
  }

  /**
   * Compact a session's conversation now ("Compact now", `SessionService.compact`), so the next
   * message queues behind the compaction. False when it can't now (a provider that can't compact
   * on demand, a turn running, the runner away); never throws.
   */
  async compact(sessionId: string): Promise<boolean> {
    try {
      await this.deps.sessions.compact(sessionId);
      return true;
    } catch (error) {
      // A provider that can't compact on demand is no news: its own compaction still runs.
      if (!(error instanceof ServiceError && error.code === "unsupported")) {
        this.deps.log?.(`factory: compact ${sessionId}: ${errorMessage(error)}`);
      }
      return false;
    }
  }

  /**
   * Withdraw the factory's messages still waiting in a session's queue (a rebase or revise
   * request for a PR that merged or closed meanwhile). Returns how many were withdrawn; never
   * throws.
   */
  withdrawQueued(sessionId: string): number {
    try {
      return this.deps.sessions.dropQueued(sessionId, "factory");
    } catch (error) {
      this.deps.log?.(`factory: withdraw queued ${sessionId}: ${errorMessage(error)}`);
      return 0;
    }
  }

  /**
   * Whether a message to the session waits in its queue or is on its way to the runner: the
   * session hasn't started that turn yet, though it may look idle (a compaction just ended).
   */
  hasPendingMessage(sessionId: string): boolean {
    return this.deps.sessions.hasOutbox(sessionId) || this.deps.sessions.isDelivering(sessionId);
  }

  /**
   * Start a turn with this message now, or not at all: it is never queued, so a turn the
   * factory admitted under its agent limit can't start later, past that limit. Throws when a
   * turn is running or the runner can't take it (away, timed out). For a session that is not
   * busy (the queue is only used for one that hasn't started yet).
   */
  async startTurn(sessionId: string, text: string, tier?: TurnTier): Promise<void> {
    const res = await this.deps.sessions.send(
      sessionId,
      { input: brief(text, tier), whenBusy: "reject" },
      "factory",
    );
    if (res.status !== "sent") throw new Error(`The message was ${res.status}, not sent`);
  }

  /**
   * Whether `provider` can change a running session's model and keep the conversation
   * (`ProviderCapabilities.liveModel`, set by the Claude and ACP adapters).
   */
  canSwitchModel(provider: string): boolean {
    const info = this.deps.runner.providers().find((p) => p.id === provider);
    return info?.capabilities?.liveModel === true;
  }

  /**
   * Set the model the session's next turn runs on (`PATCH /api/sessions/:id`): saved on the
   * session and applied on the runner right before that turn, so a running turn keeps its own.
   */
  async setModel(sessionId: string, model: string | null): Promise<void> {
    await this.deps.sessions.update(sessionId, { model });
  }

  /** Stop every live factory session of a project (kill switch). Returns the stopped ids. */
  stopAll(projectId: string): Promise<string[]> {
    return this.stopWhere(projectId, () => true);
  }

  /**
   * Stop the scout and its area reviewers (a drain begins: they only find new work). Returns
   * the stopped ids.
   */
  stopScouts(projectId: string): Promise<string[]> {
    return this.stopWhere(
      projectId,
      (s) => s.workKey === SCOUT_WORK_KEY || s.workKey.startsWith(LENS_WORK_KEY_PREFIX),
    );
  }

  private async stopWhere(projectId: string, which: (s: Session) => boolean): Promise<string[]> {
    const stopped: string[] = [];
    for (const s of this.list(projectId)) {
      if (ENDED_STATUSES.has(s.status) || !which(s)) continue;
      try {
        await this.deps.sessions.stop(s.id);
        stopped.push(s.id);
      } catch (error) {
        this.deps.log?.(`factory: stop ${s.id}: ${errorMessage(error)}`);
      }
    }
    return stopped;
  }

  /**
   * Factory sessions work on branches of their own, so they ask for a worktree unless they name
   * another workspace: in a project folder that isn't a git repository they are refused
   * (`not_a_repo`), never run in the folder in place.
   */
  private start(req: StartSessionRequestInit): Promise<StartSessionResponse> {
    const { effort: asked, ...rest } = req;
    // An effort the model doesn't offer is dropped (`supportedEffort`): it runs at its default.
    const info = this.deps.runner.providers().find((p) => p.id === req.provider);
    const effort = supportedEffort(info, req.model ?? null, asked);
    return this.deps.sessions.start(
      StartSessionRequest.parse({
        role: "agent",
        startedBy: FACTORY_STARTER,
        workspace: { mode: "worktree" },
        ...rest,
        ...(effort ? { effort } : {}),
      }),
    );
  }
}
