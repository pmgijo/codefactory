import {
  type AgentEventOf,
  CHECK_BASE_ENV,
  type CheckResult,
  type CheckRunOutcome,
  checkTimeoutMs,
  type Project,
  type RawEventEnvelope,
  type Session,
  type TurnTier,
  turnGates,
  type UserInput,
} from "@codefactory/contracts";
import type { Db } from "../../db/client";
import type { EventStore } from "../../events/store";
import { lastAssistantMessage } from "../../mcp/tools/shared/session-items";
import { errorMessage } from "../errors";
import type { InboxService } from "../inbox-service";
import type { RunnerPort } from "../runner-port";
import { type ActiveRun, writeCard } from "./check-card";
import { latestFailedRun, leftoverRuns } from "./check-leftovers";
import { checksMessage, loopSkipReason } from "./checks";
import { raiseChecksStopped, settleChecksStopped } from "./checks-stopped";
import { worktreeStanding } from "./gate-checkpoints";
import {
  type BaselineReader,
  type GatePredicate,
  lastRunOf,
  markOnBase,
  ownFailures,
  pendingResults,
  unchangedVerdict,
} from "./gate-runs";
import type { SessionRepo } from "./repo";

/** Added to a check's own timeout before CodeFactory stops waiting for the runner's answer. */
const RUNNER_MARGIN_MS = 60_000;

export interface ChecksLoopDeps {
  db: Db;
  store: EventStore;
  repo: SessionRepo;
  /** The session's project, for its agent environment setting (`agentCiEnv`). */
  project: (projectId: string) => Project | undefined;
  /** The runner that hosts the session. */
  runnerOf: (sessionId: string) => RunnerPort;
  /** Send CodeFactory's message to an idle session, starting a turn. */
  send: (sessionId: string, input: UserInput) => Promise<unknown>;
  /** A message waits for the session or is on its way to it: it takes over from the loop. */
  hasPendingMessage: (sessionId: string) => boolean;
  /**
   * Whether checks run after a turn of this session, asked once the turn has ended. Whoever owns
   * the session's work may say no (work that isn't changing code yet). Absent: they always do.
   */
  runsAfterTurn?: GatePredicate;
  /**
   * Where a session's failing gates stand on the branch its work started from, asked once a run
   * found failures. Absent, or null for a session: every failure is the session's own.
   */
  baseline?: BaselineReader;
  /**
   * Asked when a run passes, so a "fails on the default branch" item that is still open can look
   * again and close once the branch is green (`recheckGateRed`). Best effort: it never holds the
   * run. Absent: nothing is looked at again.
   */
  afterPass?: (session: Session) => Promise<void>;
  /**
   * Where a session that stopped with checks still failing is reported (`checks-stopped.ts`).
   * Absent: nothing is raised.
   */
  inbox?: InboxService;
  /**
   * Asked once at the round cap while the gates still fail: a factory builder's one escalation
   * (§15.4 rule 1). Returns what the extra round's message records, with the session's model
   * already changed where the provider can, or null for a session that doesn't escalate (every
   * session a person started, and every factory one with no tier above its own). Absent: none.
   */
  escalate?: (session: Session) => Promise<TurnTier | null>;
  /**
   * Whether checks that fail the same way two rounds in a row end the rounds early, as at the
   * cap (`sessions.stopOnRepeatedFailure`). Absent: they don't.
   */
  stopOnRepeat?: () => boolean;
  log?: (message: string) => void;
}

/**
 * "Keep going until checks pass" (§9 Project checks). After a root turn of an agent session
 * completes (not a compaction), when the session keeps going until checks pass, this runs the
 * session's frozen checks one by one on its runner, in its working directory, and shows them as
 * a card in that turn. When some fail and rounds are left, it sends them to the agent in a `codefactory` message,
 * which starts the next round; when all pass, or the rounds run out, the session stays idle.
 * Only `turn` gates run (§9 Gates). A turn that left the worktree as the last run found it has
 * nothing new to check: after a run that passed nothing runs, and after one that failed a round
 * of the loop's own ends the rounds early (`unchangedVerdict`).
 * The round count is the session's (`SessionChecks.round`, kept by `SessionService` as messages
 * go out), so turns CodeFactory starts itself never add rounds. Stop, a new message, stopping or
 * archiving the session end a run (`cancel`). Runs live in memory: after a restart, cards left
 * running are marked interrupted, and their checks are cancelled on the runner once it's ready.
 */
export class ChecksLoop {
  private readonly runs = new Map<string, ActiveRun>();
  /** Sessions whose check a restart may have left running on their runner (`settleLeftovers`). */
  private readonly leftovers = new Set<string>();
  private unsubscribe: (() => void) | undefined;
  private stopped = false;

  constructor(private readonly deps: ChecksLoopDeps) {}

  start(): void {
    this.stopped = false;
    this.unsubscribe = this.deps.store.subscribe((events) => this.onEvents(events));
    this.settleLeftovers();
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribe?.();
    for (const id of [...this.runs.keys()]) void this.cancel(id, "interrupted");
  }

  /** Whether checks are running for the session now. */
  isRunning(sessionId: string): boolean {
    return this.runs.has(sessionId);
  }

  /**
   * End the session's check run, if one is running: kill the running check on the runner and
   * mark the card with `outcome`. Nothing is sent to the agent. False when none was running.
   */
  async cancel(
    sessionId: string,
    outcome: Extract<CheckRunOutcome, "stopped" | "superseded" | "interrupted">,
  ): Promise<boolean> {
    const run = this.runs.get(sessionId);
    if (!run) return false;
    this.end(sessionId, run, outcome);
    try {
      await this.deps.runnerOf(sessionId).request({ name: "check.cancel", sessionId }, 15_000);
    } catch (error) {
      this.deps.log?.(`checks for ${sessionId}: cancel: ${errorMessage(error)}`);
    }
    return true;
  }

  private onEvents(events: RawEventEnvelope[]): void {
    for (const e of events) {
      if (!e.sessionId) continue;
      const sessionId = e.sessionId;
      if (e.type === "agent.turn.completed") {
        const event = e.payload as AgentEventOf<"turn.completed">;
        // After the store notification and the queue's own flush (`SessionLifecycle`).
        setImmediate(() => void this.afterTurn(sessionId, event));
      } else if (e.type === "session.updated" && this.runs.has(sessionId)) {
        const { session } = e.payload as { session: Session };
        if (session.archivedAt || !["idle", "running"].includes(session.status)) {
          void this.cancel(sessionId, "interrupted");
        }
      }
    }
  }

  /**
   * Run the checks after a completed turn, when the session keeps going until they pass. The
   * round is the session's count (`SessionChecks.round`), whatever started the turn; once the
   * loop stopped at its cap, no turn runs them again until the count starts again (#412).
   */
  private async afterTurn(sessionId: string, event: AgentEventOf<"turn.completed">): Promise<void> {
    if (this.stopped || this.runs.has(sessionId)) return;
    const session = this.deps.repo.find(sessionId)?.session;
    const checks = session?.checks;
    if (!session || !checks || session.rootThreadId !== event.threadId) return;
    // A compaction changes no files and finishes no work: nothing to check, no round to start.
    if (this.deps.repo.turn(sessionId, event.turnId)?.kind === "compact") return;
    if (loopSkipReason(session) || this.deps.hasPendingMessage(sessionId)) return;
    if (checks.capReached) return;
    const gates = turnGates(checks.commands);
    if (gates.length === 0 || this.deps.runsAfterTurn?.(session) === false) return;
    const run: ActiveRun = {
      threadId: event.threadId,
      turnId: event.turnId,
      gates,
      checkpoint: null,
      data: {
        round: checks.round ?? 0,
        maxRounds: checks.maxRounds,
        checks: pendingResults(gates),
      },
    };
    // Held from here on, so a second turn end can't start a second run while the runner is asked.
    this.runs.set(sessionId, run);
    const last = checks.lastRun;
    // The latest checkpoint is noted on the run, for the next comparison.
    const standing = await worktreeStanding(this.deps.runnerOf(sessionId), session, this.deps.log);
    run.checkpoint = standing.checkpoint;
    const unchanged = standing.unchanged;
    if (run.outcome) return;
    const verdict = unchanged && last ? unchangedVerdict(last, run.data.round) : "run";
    if (verdict === "skip" || this.stopped || this.deps.hasPendingMessage(sessionId)) {
      // Nothing to check (or a message got there first): no card, no round.
      this.runs.delete(sessionId);
      return;
    }
    if (verdict === "end") {
      // The round changed nothing, so the checks would fail as they did: the rounds end here.
      run.data.unchanged = true;
      this.deps.repo.update(sessionId, (s) =>
        s.checks ? { ...s, checks: { ...s.checks, capReached: true } } : s,
      );
      this.end(sessionId, run, "cap_reached");
      return;
    }
    this.card(sessionId, run);
    // The checks run again: an item about an earlier stop no longer says how things stand.
    if (this.deps.inbox) settleChecksStopped(this.deps.inbox, sessionId);
    try {
      await this.runChecks(session, run);
    } catch (error) {
      this.deps.log?.(`checks for ${sessionId}: ${errorMessage(error)}`);
      if (!run.outcome) this.end(sessionId, run, "interrupted");
    }
  }

  private async runChecks(session: Session, run: ActiveRun): Promise<void> {
    const sessionId = session.id;
    const project = session.projectId ? this.deps.project(session.projectId) : undefined;
    // What the work started from, for gates that look at changed files only (§9 Gates).
    const env = session.baseBranch ? { [CHECK_BASE_ENV]: session.baseBranch } : undefined;
    for (const [index, check] of run.gates.entries()) {
      if (run.outcome) return;
      this.setCheck(sessionId, run, index, { status: "running" });
      const timeoutMs = checkTimeoutMs(check);
      let result: CheckResult;
      try {
        const r = await this.deps.runnerOf(sessionId).request(
          {
            name: "check.run",
            sessionId,
            cwd: session.cwd,
            command: check.command,
            timeoutMs,
            ...(project?.agentCiEnv === false ? { ciEnv: false } : {}),
            ...(env ? { env } : {}),
          },
          timeoutMs + RUNNER_MARGIN_MS,
        );
        result = {
          command: check.command,
          ...(check.name ? { name: check.name } : {}),
          status: r.cancelled
            ? "cancelled"
            : r.timedOut
              ? "timed_out"
              : r.exitCode === 0
                ? "passed"
                : "failed",
          exitCode: r.exitCode,
          durationMs: r.durationMs,
          ...(r.output ? { output: r.output } : {}),
          ...(r.truncated ? { truncated: true } : {}),
        };
      } catch (error) {
        if (run.outcome) return;
        // The runner went away or the folder is gone: the run can't finish.
        this.setCheck(sessionId, run, index, { status: "cancelled", output: errorMessage(error) });
        this.end(sessionId, run, "interrupted");
        return;
      }
      if (run.outcome) return;
      run.data.checks[index] = result;
      this.card(sessionId, run);
    }
    await this.finish(sessionId, run);
  }

  /** Every check has run: pass, send the failures back for another round, or stop at the cap. */
  private async finish(sessionId: string, run: ActiveRun): Promise<void> {
    // Gates that fail where the work started from aren't this session's to fix. The run stays
    // in flight while that is read, so nothing else takes the session for idle meanwhile.
    const unguarded = await this.readBaseline(sessionId, run);
    if (run.outcome) return;
    // Every gate ran: the session keeps how it ended, whatever happens next.
    const before = this.deps.repo.find(sessionId)?.session.checks?.lastRun;
    const lastRun = lastRunOf(run.data, { checkpoint: run.checkpoint, unguarded });
    this.deps.repo.update(sessionId, (s) =>
      s.checks ? { ...s, checks: { ...s.checks, lastRun } } : s,
    );
    if (ownFailures(run.data).length === 0) {
      this.end(sessionId, run, "passed");
      this.lookAgainAtBase(sessionId);
      return;
    }
    const session = this.deps.repo.find(sessionId)?.session;
    // Switched off, or another message got there first while the last check ran.
    if (!session || loopSkipReason(session) || this.deps.hasPendingMessage(sessionId)) {
      return this.end(sessionId, run, "stopped");
    }
    const maxRounds = session.checks?.maxRounds ?? run.data.maxRounds;
    run.data.maxRounds = maxRounds;
    // The round the loop sent changed nothing about the failure: another would likely repeat it,
    // so it ends here as at the cap (a factory builder still gets its round on the next tier).
    const repeated =
      run.data.round > 0 &&
      run.data.round < maxRounds &&
      this.deps.stopOnRepeat?.() === true &&
      !!lastRun.signature &&
      before?.signature === lastRun.signature;
    const atCap = run.data.round >= maxRounds || repeated;
    // At the cap, one more round on the next tier up, for a factory builder that has one (§15.4
    // rule 1). Once: the round after it that still fails ends at the cap as any other.
    let tier: TurnTier | null = null;
    if (atCap && !session.checks?.escalated && this.deps.escalate) {
      tier = await this.deps.escalate(session).catch((error: unknown) => {
        this.deps.log?.(`checks for ${sessionId}: escalation: ${errorMessage(error)}`);
        return null;
      });
      if (run.outcome) return;
    }
    if (atCap && !tier) {
      if (repeated) run.data.repeated = true;
      // For good: no turn CodeFactory starts itself runs the checks again (#412).
      this.deps.repo.update(sessionId, (s) =>
        s.checks
          ? { ...s, checks: { ...s.checks, capReached: true, ...(repeated ? { repeated } : {}) } }
          : s,
      );
      return this.end(sessionId, run, "cap_reached");
    }
    if (tier) {
      this.deps.repo.update(sessionId, (s) =>
        s.checks ? { ...s, checks: { ...s.checks, escalated: true } } : s,
      );
    }
    const round = run.data.round + 1;
    const text = checksMessage(run.data, round);
    this.end(sessionId, run, "continuing");
    try {
      await this.deps.send(sessionId, {
        text,
        attachments: [],
        from: "codefactory",
        checksRound: round,
        ...(tier ? { tier } : {}),
      });
    } catch (error) {
      this.deps.log?.(`checks for ${sessionId}: send: ${errorMessage(error)}`);
    }
  }

  /** A run passed: let an open default-branch item look at the branch again (`afterPass`). */
  private lookAgainAtBase(sessionId: string): void {
    const session = this.deps.repo.find(sessionId)?.session;
    if (!this.deps.afterPass || !session) return;
    this.deps.afterPass(session).catch((error: unknown) => {
      this.deps.log?.(`checks for ${sessionId}: default branch: ${errorMessage(error)}`);
    });
  }

  /**
   * Ask the owner of the session's work where its failing gates stand on the base (`baseline`),
   * and mark those that fail there too. True when some couldn't be read.
   */
  private async readBaseline(sessionId: string, run: ActiveRun): Promise<boolean> {
    const failed = run.data.checks.filter((c) => c.status === "failed" || c.status === "timed_out");
    const session = this.deps.repo.find(sessionId)?.session;
    if (failed.length === 0 || !this.deps.baseline || !session) return false;
    const gates = run.gates.filter((g) => failed.some((r) => r.command === g.command));
    try {
      const base = await this.deps.baseline(session, gates);
      if (!base || run.outcome) return false;
      run.data.checks = markOnBase(run.data.checks, base.onBase);
      return base.unguarded;
    } catch (error) {
      this.deps.log?.(`checks for ${sessionId}: baseline: ${errorMessage(error)}`);
      return false;
    }
  }

  private setCheck(
    sessionId: string,
    run: ActiveRun,
    index: number,
    change: Partial<CheckResult>,
  ): void {
    const current = run.data.checks[index];
    if (!current) return;
    run.data.checks[index] = { ...current, ...change };
    this.card(sessionId, run);
  }

  /** Close the run with `outcome`: checks still pending or running count as cancelled. */
  private end(sessionId: string, run: ActiveRun, outcome: CheckRunOutcome): void {
    if (run.outcome) return;
    run.outcome = outcome;
    if (this.runs.get(sessionId) === run) this.runs.delete(sessionId);
    run.data.checks = run.data.checks.map((c) =>
      c.status === "pending" || c.status === "running"
        ? { ...c, status: "cancelled", exitCode: null }
        : c,
    );
    this.card(sessionId, run);
    if (outcome === "cap_reached") this.reportStop(sessionId, run);
  }

  /** The loop stopped with checks still failing: the person hears, through the inbox. */
  private reportStop(sessionId: string, run: ActiveRun): void {
    const session = this.deps.repo.find(sessionId)?.session;
    if (!this.deps.inbox || !session) return;
    // A round that changed nothing ran no checks: the item quotes the run that last failed.
    const data = run.data.unchanged ? this.lastFailed(sessionId, run) : run.data;
    try {
      // `finish` noted on the session whether the default branch could be read for this run.
      const unguarded = session.checks?.lastRun?.unguarded === true;
      const said = lastAssistantMessage(this.deps.db, session);
      raiseChecksStopped(this.deps.inbox, session, data, undefined, unguarded, said);
    } catch (error) {
      this.deps.log?.(`checks for ${sessionId}: inbox: ${errorMessage(error)}`);
    }
  }

  /** The session's latest check card with a failing check, for a stop that ran none itself. */
  private lastFailed(sessionId: string, run: ActiveRun): ActiveRun["data"] {
    const earlier = latestFailedRun(this.deps.db, sessionId, run.turnId);
    return earlier ? { ...earlier, unchanged: true, maxRounds: run.data.maxRounds } : run.data;
  }

  /** Write the run's card into the turn it follows: running, or ended with its outcome. */
  private card(sessionId: string, run: ActiveRun): void {
    if (this.stopped && !run.outcome) return;
    writeCard(this.deps.store, sessionId, run, this.deps.log);
  }

  /**
   * Cards a restart left running are marked interrupted. The runner outlives the server, so a
   * check may still run there, holding the session's check slot: it is cancelled once the
   * runner is connected again.
   */
  private settleLeftovers(): void {
    const left = leftoverRuns(this.deps.db);
    for (const { sessionId, run } of left) this.end(sessionId, run, "interrupted");
    for (const { sessionId } of left) this.leftovers.add(sessionId);
    this.onRunnerReady();
  }

  /** A runner is connected and ready: cancel there the checks a restart left running. */
  onRunnerReady(): void {
    for (const sessionId of [...this.leftovers]) void this.cancelLeftover(sessionId);
  }

  private async cancelLeftover(sessionId: string): Promise<void> {
    // A run started since is this server's own: it is never cancelled here.
    if (this.stopped || this.runs.has(sessionId)) {
      this.leftovers.delete(sessionId);
      return;
    }
    try {
      await this.deps.runnerOf(sessionId).request({ name: "check.cancel", sessionId }, 15_000);
      this.leftovers.delete(sessionId);
    } catch (error) {
      // Not connected yet: tried again when a runner is ready.
      this.deps.log?.(`checks for ${sessionId}: cancel after restart: ${errorMessage(error)}`);
    }
  }
}
