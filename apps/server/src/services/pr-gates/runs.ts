import {
  CHECK_BASE_ENV,
  checkTimeoutMs,
  type GateResult,
  gateName,
  isActiveSession,
  type Project,
  type ProjectCheck,
  parseGithubPrId,
  type Session,
} from "@codefactory/contracts";
import { errorMessage } from "../errors";
import { worktreeCommit } from "../factory/pr-gate-runs";
import { gateResult, withGateResults } from "../factory/pr-gates";
import type { RunnerPort } from "../runner-port";
import type { SessionRepo } from "../sessions/repo";
import type { PrGateStore } from "./store";

/** Added to a gate's own timeout before the server stops waiting for the runner. */
const RUNNER_MARGIN_MS = 60_000;
/** How long after a run that couldn't finish (the runner away) the next one may start. */
export const SESSION_GATE_RETRY_MS = 5 * 60_000;

/** Why a pull request's last run recorded nothing, for the head it was started on. */
export type SessionGateStop =
  /**
   * The session's worktree is at another commit than the pull request's head (`at`; null:
   * unknown). `sessionAt` is the session's `updatedAt` then: looked at again once it changed.
   */
  | { kind: "off_head"; head: string; at: string | null; sessionAt: string }
  /** The runner couldn't run them; tried again after `SESSION_GATE_RETRY_MS`. */
  | { kind: "error"; head: string; detail: string; when: number };

interface ActiveRun {
  head: string;
  gate: string;
  sessionId: string;
  cancelled: boolean;
  done: Promise<void>;
}

export interface SessionGateRunDeps {
  records: PrGateStore;
  repo: SessionRepo;
  runnerOf: (sessionId: string) => RunnerPort;
  /** Commands of the failing gates that fail on the default branch too. */
  onBase: (project: Project, session: Session, failing: ProjectCheck[]) => Promise<string[]>;
  /** The session's turn checks run, or a message waits for it. */
  busy: (sessionId: string) => boolean;
  now: () => Date;
  log?: (message: string) => void;
}

/** The id a pull request's gates run under on the runner: one run per pull request at a time. */
export function sessionGateRunId(recordId: string): string {
  return `pr-gates:${recordId}`;
}

/**
 * The `pr` gate runs of sessions' pull requests in flight (§9 Gates on a session's pull
 * request), one per pull request. A run goes on in the background, gate by gate, in the
 * session's worktree, and records results only when the worktree was at the pull request's head
 * before and after, and the session took no turn meanwhile. The worktree is never moved. Runs
 * live in memory: after a restart the head has no results and a run starts again.
 */
export class SessionGateRuns {
  private readonly runs = new Map<string, ActiveRun>();
  private readonly stops = new Map<string, SessionGateStop>();

  constructor(private readonly deps: SessionGateRunDeps) {}

  /** The gate running for the pull request now, if a run is in flight on `head`. */
  running(recordId: string, head: string): string | null {
    const run = this.runs.get(recordId);
    return run && run.head === head && !run.cancelled ? run.gate : null;
  }

  isRunning(recordId: string): boolean {
    return this.runs.has(recordId);
  }

  /** Why the last run on `head` recorded nothing; null when it didn't stop that way. */
  stopped(recordId: string, head: string): SessionGateStop | null {
    const stop = this.stops.get(recordId);
    return stop && stop.head === head ? stop : null;
  }

  /** Every run in flight has ended (tests). */
  async idle(): Promise<void> {
    while (this.runs.size > 0) await Promise.all([...this.runs.values()].map((r) => r.done));
  }

  /** End the runs in this session's worktree: it took a turn, or was stopped or archived. */
  cancelFor(sessionId: string): void {
    for (const [recordId, run] of this.runs) {
      if (run.sessionId !== sessionId || run.cancelled) continue;
      run.cancelled = true;
      void this.deps
        .runnerOf(sessionId)
        .request({ name: "check.cancel", sessionId: sessionGateRunId(recordId) }, 15_000)
        .catch((error: unknown) =>
          this.deps.log?.(`pr gates of ${recordId}: cancel: ${errorMessage(error)}`),
        );
    }
  }

  /**
   * Run `gates` on `head` in `session`'s worktree. No-op while a run of the pull request is in
   * flight. `then` runs once it has ended, whatever it recorded.
   */
  start(
    recordId: string,
    project: Project,
    session: Session,
    head: string,
    gates: ProjectCheck[],
    then: () => void,
  ): void {
    const first = gates[0];
    if (this.runs.has(recordId) || !first) return;
    this.stops.delete(recordId);
    const run: ActiveRun = {
      head,
      gate: gateName(first),
      sessionId: session.id,
      cancelled: false,
      done: Promise.resolve(),
    };
    this.runs.set(recordId, run);
    run.done = this.run(recordId, project, session, gates, run)
      .catch((error: unknown) => {
        const detail = errorMessage(error);
        this.deps.log?.(`pr gates of ${recordId}: ${detail}`);
        if (!run.cancelled) {
          const when = this.deps.now().getTime();
          this.stops.set(recordId, { kind: "error", head, detail, when });
        }
      })
      .finally(() => {
        if (this.runs.get(recordId) === run) this.runs.delete(recordId);
        then();
      });
  }

  private async run(
    recordId: string,
    project: Project,
    session: Session,
    gates: ProjectCheck[],
    run: ActiveRun,
  ): Promise<void> {
    const pr = parseGithubPrId(recordId);
    if (!pr) return;
    const runner = this.deps.runnerOf(session.id);
    const cwd = session.cwd;
    const before = await worktreeCommit(runner, cwd);
    if (before !== run.head) {
      const sessionAt = this.deps.repo.find(session.id)?.session.updatedAt ?? session.updatedAt;
      this.stops.set(recordId, { kind: "off_head", head: run.head, at: before, sessionAt });
      return;
    }
    const env = session.baseBranch ? { [CHECK_BASE_ENV]: session.baseBranch } : undefined;
    const results: GateResult[] = [];
    for (const gate of gates) {
      if (run.cancelled) return;
      run.gate = gateName(gate);
      const timeoutMs = checkTimeoutMs(gate);
      const ran = await runner.request(
        {
          name: "check.run",
          sessionId: sessionGateRunId(recordId),
          cwd,
          command: gate.command,
          timeoutMs,
          ...(project.agentCiEnv === false ? { ciEnv: false } : {}),
          ...(env ? { env } : {}),
        },
        timeoutMs + RUNNER_MARGIN_MS,
      );
      if (ran.cancelled || run.cancelled) return;
      results.push(gateResult(gate, run.head, ran, this.deps.now().toISOString()));
    }
    // Results count only for the commit they ran on, in a worktree nobody changed meanwhile.
    const after = await worktreeCommit(runner, cwd);
    const now = this.deps.repo.find(session.id)?.session;
    if (run.cancelled || after !== run.head || !now || isActiveSession(now)) return;
    if (this.deps.busy(session.id)) return;
    const failing = gates.filter((g) =>
      results.some((r) => r.command === g.command && r.status !== "passed"),
    );
    // A gate that fails on the default branch too isn't this change's failure.
    const onBase = failing.length > 0 ? await this.deps.onBase(project, now, failing) : [];
    if (run.cancelled) return;
    const marked = results.map((r) =>
      onBase.includes(r.command) && r.status !== "passed" ? { ...r, onBase: true } : r,
    );
    this.deps.records.update(pr.projectId, pr.number, (r) => ({
      ...r,
      gates: withGateResults(r.gates, marked, [run.head]),
    }));
  }
}
