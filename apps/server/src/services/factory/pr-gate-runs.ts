import {
  CHECK_BASE_ENV,
  checkTimeoutMs,
  type FactoryItem,
  type GateResult,
  gateName,
  type Project,
  type ProjectCheck,
  type Session,
} from "@codefactory/contracts";
import { errorMessage } from "../errors";
import type { RunnerPort } from "../runner-port";
import type { FactoryContext } from "./context";
import { gatesOnBase } from "./guard-state";
import { gateResult, gateRunId, withGateResults } from "./pr-gates";
import { isBusy } from "./sessions";

/** Added to a gate's own timeout before the server stops waiting for the runner. */
const RUNNER_MARGIN_MS = 60_000;
/** How long after a run that couldn't finish (the runner away) the next one starts. */
export const GATE_RETRY_MS = 5 * 60_000;

/** Why an item's last run recorded nothing, for the head it was started on. */
export type GateRunStop =
  /**
   * The worktree is at another commit than the pull request's head (`at`; null: unknown).
   * `agentAt` is its agent's `updatedAt` then: tried again once the agent has changed since
   * (a turn may have moved the worktree).
   */
  | { kind: "off_head"; head: string; at: string | null; agentAt: string }
  /** The runner couldn't run them; tried again after `GATE_RETRY_MS`. */
  | { kind: "error"; head: string; detail: string; when: number };

interface ActiveRun {
  head: string;
  /** The gate running now, as views call it. */
  gate: string;
  agentId: string;
  cancelled: boolean;
  done: Promise<void>;
}

/** The commit the worktree's checked-out branch is at; null when it can't be told. */
export async function worktreeCommit(runner: RunnerPort, cwd: string): Promise<string | null> {
  const git = await runner.request({ name: "git.branches", cwd }, 30_000);
  if (!git.current) return null;
  return git.branches.find((b) => !b.remote && b.name === git.current)?.commit ?? null;
}

/**
 * The `pr` gate runs in flight (§10.1, Gates on the pull request), one per item at a time. A run
 * is started by the verify step and goes on in the background, so a slow test suite never holds
 * up the loop's tick. It runs the gates one by one in the work's worktree, on the runner that
 * hosts it, and records their results on the item only when the worktree was at the pull
 * request's head before and after, and no agent took a turn in it meanwhile. Runs live in
 * memory: after a restart the verify step finds no results for the head and starts again.
 */
export class PrGateRuns {
  private readonly runs = new Map<string, ActiveRun>();
  private readonly stops = new Map<string, GateRunStop>();
  /** The head each item's worktree was last brought to for its gates (`work-worktree.ts`). */
  private readonly brought = new Map<string, string>();

  /** The gate running for the item now, if a run is in flight on `head`. */
  running(itemId: string, head: string): string | null {
    const run = this.runs.get(itemId);
    return run && run.head === head && !run.cancelled ? run.gate : null;
  }

  /** The head the item's run in flight is on (cancelled or not); null when none is. */
  headOf(itemId: string): string | null {
    return this.runs.get(itemId)?.head ?? null;
  }

  /** Whether any run of the item is in flight, on whichever head. */
  isRunning(itemId: string): boolean {
    return this.runs.has(itemId);
  }

  /** Why the item's last run on `head` recorded nothing; null when it didn't stop that way. */
  stopped(itemId: string, head: string): GateRunStop | null {
    const stop = this.stops.get(itemId);
    return stop && stop.head === head ? stop : null;
  }

  /** The worktree was brought to the head, or the head moved on: the next run starts afresh. */
  forget(itemId: string): void {
    this.stops.delete(itemId);
  }

  /** Whether the item's worktree was already brought to `head` for its gates (once per head). */
  broughtTo(itemId: string, head: string): boolean {
    return this.brought.get(itemId) === head;
  }

  /** The item's worktree was brought to `head`: its gates start afresh there. */
  markBrought(itemId: string, head: string): void {
    this.brought.set(itemId, head);
    this.stops.delete(itemId);
  }

  /** Every run in flight has ended (tests). */
  async idle(): Promise<void> {
    while (this.runs.size > 0) await Promise.all([...this.runs.values()].map((r) => r.done));
  }

  /** End the item's run: the head moved, or an agent took a turn in the worktree. */
  cancel(ctx: FactoryContext, itemId: string): void {
    const run = this.runs.get(itemId);
    if (!run || run.cancelled) return;
    run.cancelled = true;
    void ctx
      .runnerOf(run.agentId)
      .request({ name: "check.cancel", sessionId: gateRunId(itemId) }, 15_000)
      .catch((error: unknown) =>
        ctx.log?.(`factory: gates of ${itemId}: cancel: ${errorMessage(error)}`),
      );
  }

  /** Run `gates` for the item on `head`, in `agent`'s worktree. No-op while one is in flight. */
  start(
    ctx: FactoryContext,
    project: Project,
    item: FactoryItem,
    agent: Session,
    head: string,
    gates: ProjectCheck[],
  ): void {
    const first = gates[0];
    if (this.runs.has(item.id) || !first) return;
    this.stops.delete(item.id);
    const run: ActiveRun = {
      head,
      gate: gateName(first),
      agentId: agent.id,
      cancelled: false,
      done: Promise.resolve(),
    };
    this.runs.set(item.id, run);
    run.done = this.run(ctx, project, item.id, agent, gates, run)
      .catch((error: unknown) => {
        const detail = errorMessage(error);
        ctx.log?.(`factory: gates of ${item.id}: ${detail}`);
        if (!run.cancelled) {
          this.stops.set(item.id, { kind: "error", head, detail, when: ctx.now().getTime() });
        }
      })
      .finally(() => {
        if (this.runs.get(item.id) === run) this.runs.delete(item.id);
      });
  }

  private async run(
    ctx: FactoryContext,
    project: Project,
    itemId: string,
    agent: Session,
    gates: ProjectCheck[],
    run: ActiveRun,
  ): Promise<void> {
    const runner = ctx.runnerOf(agent.id);
    const cwd = agent.cwd;
    const before = await worktreeCommit(runner, cwd);
    if (before !== run.head) {
      const agentAt = ctx.repo.find(agent.id)?.session.updatedAt ?? agent.updatedAt;
      this.stops.set(itemId, { kind: "off_head", head: run.head, at: before, agentAt });
      return;
    }
    const env = agent.baseBranch ? { [CHECK_BASE_ENV]: agent.baseBranch } : undefined;
    const results: GateResult[] = [];
    for (const gate of gates) {
      if (run.cancelled) return;
      run.gate = gateName(gate);
      const timeoutMs = checkTimeoutMs(gate);
      const ran = await runner.request(
        {
          name: "check.run",
          sessionId: gateRunId(itemId),
          cwd,
          command: gate.command,
          timeoutMs,
          ...(project.agentCiEnv === false ? { ciEnv: false } : {}),
          ...(env ? { env } : {}),
        },
        timeoutMs + RUNNER_MARGIN_MS,
      );
      if (ran.cancelled || run.cancelled) return;
      results.push(gateResult(gate, run.head, ran, ctx.now().toISOString()));
    }
    // Results count only for the commit they ran on, in a worktree nobody changed meanwhile.
    const after = await worktreeCommit(runner, cwd);
    const now = ctx.repo.find(agent.id)?.session;
    if (run.cancelled || after !== run.head || !now || isBusy(now)) return;
    const failing = gates.filter((g) =>
      results.some((r) => r.command === g.command && r.status !== "passed"),
    );
    // A gate that fails on the default branch too isn't this change's failure.
    const onBase = failing.length > 0 ? (await gatesOnBase(ctx, project, failing)).onBase : [];
    if (run.cancelled) return;
    const marked = results.map((r) =>
      onBase.includes(r.command) && r.status !== "passed" ? { ...r, onBase: true } : r,
    );
    ctx.store.updateItem(itemId, (i) => ({
      ...i,
      gates: withGateResults(i.gates, marked, [run.head]),
    }));
  }
}
