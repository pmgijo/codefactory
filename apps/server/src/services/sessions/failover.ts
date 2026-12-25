import {
  type AgentEventOf,
  agentEventToNewEvent,
  type ErrorInfo,
  FAILOVER_PROVIDERS,
  type HandoffSessionRequest,
  PROVIDER_FAILOVER_CODE,
  type ProviderDownReason,
  type RawEventEnvelope,
  type Session,
  type UserInput,
} from "@codefactory/contracts";
import type { EventStore } from "../../events/store";
import { errorMessage } from "../errors";
import { isFactorySession } from "../factory/starter";
import type { ProviderHealth } from "../providers/failover-health";
import type { RunnerPort } from "../runner-port";
import type { SessionRepo } from "./repo";

/**
 * Provider failover for agent sessions (`provider-failover.ts` in contracts), under the switch
 * "Switch provider automatically when a limit is hit". On a root turn that failed because of its
 * provider:
 * - `auth` on a session that uses CodeFactory's gateway: once, its agent process is closed and
 *   the session continues, which opens it again with the key as the keychain holds it now. No
 *   runner restart, and the conversation carries on through its resume token.
 * - `auth` again (or without the gateway), `usage_limit` (a gateway budget included), or a
 *   transient failure the automatic retries gave up on: the provider is marked down, and the
 *   session is handed off (§9) to the other provider of the pair, on its branch with a brief of
 *   its work. A review has no branch to hand off, so the same review starts again on the other
 *   provider. The source stops, so nothing continues it twice.
 * A session failover takes is left alone by the automatic retry (`taken`); when failover can't
 * help (no stand-in, no branch), it gives the session back (`release`). Factory sessions get the
 * key reload only: anything more is the factory's, which moves its builders and reviewers between
 * providers itself (§10.1, Provider availability), and waits while a reload is under way
 * (`isTaken`).
 */

export interface AgentFailoverDeps {
  store: Pick<EventStore, "subscribe" | "append">;
  repo: Pick<SessionRepo, "find" | "update">;
  health: ProviderHealth;
  /** The runner that hosts a session. */
  runnerFor: (sessionId: string) => Pick<RunnerPort, "request" | "providers">;
  /** Whether CodeFactory's gateway is on for this provider (`resolveGateway`). */
  usesGateway: (provider: string) => Promise<boolean>;
  /** Send a message from CodeFactory to a session (it reopens the session when needed). */
  send: (sessionId: string, input: UserInput) => Promise<unknown>;
  handoff: (sessionId: string, req: HandoffSessionRequest) => Promise<{ sessionId: string }>;
  /** Review `sourceId`'s changes on `provider` (`SessionService.review`). */
  review: (sourceId: string, req: { provider: string }) => Promise<{ sessionId: string }>;
  /** The gateway rejected the key it holds now for this provider (its fingerprint is kept). */
  keyRejected?: (provider: string) => Promise<void>;
  /** The session an earlier failover moved this one's work to, if any (`failoverContinuation`). */
  continuation?: (session: Session) => Session | undefined;
  /** The session's newest request that got no answer, to pass on (`unansweredRequest`). */
  lastRequest?: (session: Session) => UserInput | null;
  /** Give a session back to the automatic retry, which decides about it as usual. */
  release: (sessionId: string) => void;
  log?: (message: string) => void;
}

const NAMES: Record<string, string> = { claude: "Claude", copilot: "GitHub Copilot" };
const nameOf = (provider: string) => NAMES[provider] ?? provider;

/** Why a provider failed, from its error. */
export function downReason(error: ErrorInfo, gateway: boolean): ProviderDownReason | null {
  if (error.kind === "auth") return gateway ? "key" : "signin";
  if (error.kind === "usage_limit") return "limit";
  if (error.kind === "transient") return "unreachable";
  // The provider can't run here as set up (an organization's managed settings refuse it): kept
  // off like a limit, which is checked again after hours rather than minutes.
  if (error.kind === "setup") return "limit";
  return null;
}

/** Why a provider stopped when the organization's settings block it on this computer. */
const BLOCKED_TEXT = "your organization's settings block it on this computer";

const REASON_TEXT: Record<ProviderDownReason, string> = {
  key: "the gateway says its key is invalid: update it in Settings, Model gateway",
  signin: "its sign-in failed",
  limit: "it reached a usage limit or budget",
  unreachable: "it kept failing to answer",
};

export class AgentFailover {
  private readonly taken = new Set<string>();
  /** Sessions whose key was reloaded since their last good turn. */
  private readonly reloaded = new Set<string>();
  private unsubscribe: (() => void) | undefined;
  private work: Promise<void> = Promise.resolve();

  constructor(private readonly deps: AgentFailoverDeps) {}

  start(): void {
    this.unsubscribe = this.deps.store.subscribe((events) => this.onEvents(events));
  }

  stop(): void {
    this.unsubscribe?.();
  }

  /** Whether failover acts on this session, so the automatic retry leaves it alone. */
  isTaken(sessionId: string): boolean {
    return this.taken.has(sessionId);
  }

  /** Resolves once the work started so far is done (tests). */
  idle(): Promise<void> {
    return this.work;
  }

  private eligible(sessionId: string, threadId: string): Session | undefined {
    if (!this.deps.health.enabled()) return undefined;
    const session = this.deps.repo.find(sessionId)?.session;
    if (session?.role !== "agent" || session.archivedAt) return undefined;
    if (session.rootThreadId && session.rootThreadId !== threadId) return undefined;
    if (!(FAILOVER_PROVIDERS as readonly string[]).includes(session.provider)) return undefined;
    return session;
  }

  onEvents(events: RawEventEnvelope[]): void {
    for (const e of events) {
      if (!e.sessionId) continue;
      const sessionId = e.sessionId;
      if (e.type === "agent.turn.completed") {
        this.reloaded.delete(sessionId);
        const session = this.deps.repo.find(sessionId)?.session;
        // A turn that worked on a provider marked down: it works again.
        if (session && this.deps.health.isDown(session.provider)) {
          this.deps.health.markUp(session.provider, "a session's turn worked");
        }
      } else if (e.type === "agent.turn.failed") {
        const event = e.payload as AgentEventOf<"turn.failed">;
        const session = this.eligible(sessionId, event.threadId);
        if (!session) continue;
        const kind = event.error.kind;
        // Transient trouble is the automatic retry's until it gives up (`onGaveUp`).
        if (kind !== "auth" && kind !== "usage_limit" && kind !== "setup") continue;
        // The factory moves its own sessions; only a rejected key is reloaded for it.
        if (isFactorySession(session) && kind !== "auth") continue;
        // Before the automatic retry looks at it (it decides in a microtask).
        this.taken.add(sessionId);
        this.queue(() => this.failed(session, event));
      }
    }
  }

  /** The automatic retry gave up on a transient failure: the provider stays unreachable. */
  onGaveUp(sessionId: string, threadId: string, turnId: string, error: ErrorInfo): void {
    const session = this.eligible(sessionId, threadId);
    if (!session || error.kind !== "transient" || isFactorySession(session)) return;
    this.taken.add(sessionId);
    this.queue(() =>
      this.failOver(session, { threadId, turnId }, "unreachable", error.message, null),
    );
  }

  private queue(task: () => Promise<void>): void {
    this.work = this.work
      .then(task)
      .catch((error: unknown) => this.deps.log?.(`failover: ${errorMessage(error)}`));
  }

  private async failed(session: Session, event: AgentEventOf<"turn.failed">): Promise<void> {
    const at = { threadId: event.threadId, turnId: event.turnId };
    const gateway = await this.deps.usesGateway(session.provider).catch(() => false);
    const reason = downReason(event.error, gateway);
    if (!reason) return this.giveBack(session.id);
    if (reason === "key") await this.deps.keyRejected?.(session.provider).catch(() => undefined);
    if (reason === "key" && !this.reloaded.has(session.id)) {
      if (await this.reloadKey(session, at)) return;
    }
    // The factory backs the provider off and moves the work (§10.1).
    if (isFactorySession(session)) return this.giveBack(session.id);
    const why = event.error.kind === "setup" ? BLOCKED_TEXT : undefined;
    await this.failOver(session, at, reason, event.error.message, event.error.retryAt ?? null, why);
  }

  /**
   * Close the session's agent process and continue: the launcher opens it again with the key as
   * the keychain holds it now. False when that couldn't be done.
   */
  private async reloadKey(session: Session, at: TurnRef): Promise<boolean> {
    this.reloaded.add(session.id);
    try {
      await this.deps
        .runnerFor(session.id)
        .request({ name: "session.stop", sessionId: session.id })
        .catch(() => undefined);
      this.notice(session.id, at, "key_reloaded", {
        message: `The gateway rejected ${nameOf(session.provider)}'s key. CodeFactory read the key again and continues the session.`,
        data: { action: "key_reloaded", from: session.provider, reason: "key" },
      });
      this.deps.log?.(`failover: ${session.id}: reloading the gateway key and continuing`);
      this.taken.delete(session.id);
      await this.deps.send(session.id, {
        text: "The previous turn stopped (the model gateway rejected the key); continue where you left off.",
        attachments: [],
        from: "codefactory",
      });
      return true;
    } catch (error) {
      this.taken.add(session.id);
      this.deps.log?.(`failover: ${session.id}: reloading the key: ${errorMessage(error)}`);
      return false;
    }
  }

  private async failOver(
    session: Session,
    at: TurnRef,
    reason: ProviderDownReason,
    message: string,
    retryAt: string | null,
    why: string = REASON_TEXT[reason],
  ): Promise<void> {
    const { health } = this.deps;
    health.markDown(session.provider, reason, message, retryAt);
    // Already handed off before: the request goes to that session, not to another handoff.
    if (await this.passOn(session, at, reason)) return;
    const loaded = this.deps
      .runnerFor(session.id)
      .providers()
      .map((p) => p.id);
    const to = health.fallbackFor(session.provider, loaded);
    const from = nameOf(session.provider);
    if (!to) {
      this.notice(session.id, at, "no_fallback", {
        message: `${from} stopped working (${why}), and no other provider can take the session over now.`,
        data: { action: "no_fallback", from: session.provider, reason },
      });
      return this.giveBack(session.id);
    }
    // A review reads its source's folder and has no branch to hand off: review again on `to`.
    const reviewOf = session.forkedFrom?.kind === "review" ? session.forkedFrom.sessionId : null;
    try {
      const { sessionId } = reviewOf
        ? await this.deps.review(reviewOf, { provider: to })
        : await this.deps.handoff(session.id, {
            provider: to,
            note: `${from} stopped working (${why}), so CodeFactory moved the work to ${nameOf(to)}. Carry on from where it stopped; a request it never answered comes first.`,
          });
      this.deps.repo.update(session.id, (s) =>
        s.status === "idle" || s.status === "failed" ? { ...s, status: "stopped" } : s,
      );
      const moved = reviewOf ? "started the review again" : "continued this work";
      this.notice(session.id, at, "handed_off", {
        message: `${from} stopped working (${why}), so CodeFactory ${moved} on ${nameOf(to)} in a new session.`,
        data: { action: "handed_off", from: session.provider, to, reason, sessionId },
      });
      this.deps.log?.(`failover: ${session.id} handed off to ${to} as ${sessionId} (${reason})`);
    } catch (error) {
      this.notice(session.id, at, "no_fallback", {
        message: `${from} stopped working (${why}), and the session couldn't move to ${nameOf(to)}: ${errorMessage(error)}`,
        data: { action: "no_fallback", from: session.provider, to, reason },
      });
      this.giveBack(session.id);
    }
  }

  /**
   * When an earlier failover already moved this session's work to another one (a person reopened
   * the stopped session, as before messages were passed on): send the request that just failed
   * there, and stop this one again. False when there is none, or the request couldn't be sent.
   */
  private async passOn(
    session: Session,
    at: TurnRef,
    reason: ProviderDownReason,
  ): Promise<boolean> {
    const next = this.deps.continuation?.(session);
    const request = next ? this.deps.lastRequest?.(session) : null;
    if (!next || !request) return false;
    try {
      await this.deps.send(next.id, request);
    } catch (error) {
      this.deps.log?.(`failover: ${session.id}: passing the request on: ${errorMessage(error)}`);
      return false;
    }
    this.deps.repo.update(session.id, (s) =>
      s.status === "idle" || s.status === "failed" ? { ...s, status: "stopped" } : s,
    );
    const from = nameOf(session.provider);
    const to = nameOf(next.provider);
    this.notice(session.id, at, "handed_off", {
      message: `${from} stopped working (${REASON_TEXT[reason]}), so CodeFactory sent this message to the ${to} session that continues this work.`,
      data: {
        action: "handed_off",
        from: session.provider,
        to: next.provider,
        reason,
        sessionId: next.id,
      },
    });
    this.taken.delete(session.id);
    return true;
  }

  private giveBack(sessionId: string): void {
    this.taken.delete(sessionId);
    this.deps.release(sessionId);
  }

  private notice(
    sessionId: string,
    at: TurnRef,
    action: string,
    body: { message: string; data: Record<string, string> },
  ): void {
    this.deps.store.append([
      agentEventToNewEvent(sessionId, {
        type: "item.completed",
        threadId: at.threadId,
        turnId: at.turnId,
        item: {
          id: `failover-${action}-${at.turnId}`,
          kind: "notice",
          status: "completed",
          level: action === "key_reloaded" ? "info" : "warning",
          code: PROVIDER_FAILOVER_CODE,
          message: body.message,
          data: body.data,
        },
      }),
    ]);
  }
}

type TurnRef = { threadId: string; turnId: string };
