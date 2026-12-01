import {
  type DiffRulesResult,
  type FactoryItem,
  GATE_OUTPUT_TAIL_MAX,
  type GateResult,
  type Project,
  type Session,
} from "@codefactory/contracts";
import { errorMessage } from "../errors";
import type { FactoryContext } from "./context";
import { diffRules, reversePatches } from "./diff-rules";
import type { DiffRuleInputs, GateInputs } from "./gate-checks";
import type { FactoryPr } from "./github-port";
import { GATE_RETRY_MS } from "./pr-gate-runs";
import {
  carriedResults,
  gateResultsAt,
  gatesToRun,
  projectPrGates,
  withGateResults,
} from "./pr-gates";
import { trackedHead, UPDATE, worktreeSettled } from "./rebase";

/**
 * What the verify step does about the gates on the pull request (§10.1): carries a head's
 * results over an update-branch, starts the `pr` gates a head still owes in the work's worktree,
 * reads the diff rules once per head, and says where both stand for the merge checks.
 */

/** Where the gates stand for the merge checks, and whether the worktree must be brought back. */
export interface GateStanding {
  inputs: GateInputs;
  /** The gates are owed and the work's worktree was cleaned up: bring it back first. */
  restore: boolean;
}

const short = (sha: string | null) => sha?.slice(0, 7) ?? "another commit";

/**
 * A head the merge queue made with GitHub's update-branch only merged the default branch in: the
 * results of the head before it still hold (they ran in the work's worktree; CI covers the new
 * head). Recorded on the item, each saying which head it ran on.
 */
export function carryGatesOver(ctx: FactoryContext, item: FactoryItem, pr: FactoryPr): FactoryItem {
  const prev = trackedHead(item);
  const head = pr.headSha;
  if (!prev || !head || prev === head || !item.nudges[`${UPDATE}${prev}`]) return item;
  const carried = carriedResults(item.gates, prev, head, ctx.now().toISOString());
  if (carried.length === 0) return item;
  return ctx.store.updateItem(
    item.id,
    (i) => ({ ...i, gates: withGateResults(i.gates, carried, [prev, head]) }),
    { touch: false },
  );
}

/** The audit command's result on `head`, as the `security` check reads it; null while not run. */
export function auditAt(
  item: Pick<FactoryItem, "gates">,
  head: string | null,
  command: string | null,
): { ok: boolean; detail: string } | null {
  if (!command) return null;
  const found = gateResultsAt(item, head).find(
    (r) => r.source === "audit" && r.command === command,
  );
  return found ? { ok: found.status === "passed", detail: found.outputTail ?? "" } : null;
}

/**
 * Record the audit command's result on `head` as a `security` gate of the item, so it is kept
 * across a restart and carried over an update-branch like any gate's.
 */
export function recordAudit(
  ctx: FactoryContext,
  item: FactoryItem,
  head: string,
  command: string,
  audit: { ok: boolean; detail: string },
): FactoryItem {
  const result: GateResult = {
    command,
    name: "Audit",
    kind: "security",
    source: "audit",
    head,
    status: audit.ok ? "passed" : "failed",
    // The audit keeps no exit code: only whether it passed, and the end of what it printed.
    exitCode: audit.ok ? 0 : null,
    outputTail: audit.detail.slice(-GATE_OUTPUT_TAIL_MAX),
    at: ctx.now().toISOString(),
  };
  return ctx.store.updateItem(
    item.id,
    (i) => ({ ...i, gates: withGateResults(i.gates, [result], [head]) }),
    { touch: false },
  );
}

/**
 * The project's `pr` gates on the pull request's head. Gates the head still owes are started in
 * the work's worktree when it is settled there (not mid-turn, not while it conflicts), and the
 * check waits with what they wait for. An exact revert runs none.
 */
export function gateStanding(
  ctx: FactoryContext,
  project: Project,
  item: FactoryItem,
  pr: FactoryPr,
  agent: Session | undefined,
  exactRevert: boolean,
): GateStanding {
  const defined = projectPrGates(project);
  const head = pr.headSha;
  const results = gateResultsAt(item, head);
  const inputs = (waiting: string | null): GateInputs => ({
    defined,
    results,
    waiting,
    ...(exactRevert ? { exactRevert } : {}),
  });
  if (defined.length === 0 || exactRevert) return { inputs: inputs(null), restore: false };
  if (!head) return { inputs: inputs("Waiting for the pull request's head"), restore: false };
  const owed = gatesToRun(defined, results);
  if (owed.length === 0) return { inputs: inputs(null), restore: false };
  // A run on a head that moved on, or under an agent's turn, would be for another tree.
  if (ctx.gateRuns.isRunning(item.id) && (!ctx.gateRuns.running(item.id, head) || !agent)) {
    ctx.gateRuns.cancel(ctx, item.id);
  }
  const running = ctx.gateRuns.running(item.id, head);
  if (running) {
    if (agent && !worktreeSettled(agent)) ctx.gateRuns.cancel(ctx, item.id);
    else return { inputs: inputs(`Running ${running}`), restore: false };
  }
  if (!agent) {
    return { inputs: inputs("Waiting for an agent's worktree to run them in"), restore: false };
  }
  if (agent.worktreeRemovedAt) {
    const waiting = "The work's worktree was cleaned up: bringing it back to run them";
    return { inputs: inputs(waiting), restore: true };
  }
  if (!worktreeSettled(agent)) {
    return { inputs: inputs("Waiting for the agent's turn to end"), restore: false };
  }
  if (pr.mergeable === "conflicting") {
    return { inputs: inputs("Waiting for the rebase: the head will change"), restore: false };
  }
  const stop = ctx.gateRuns.stopped(item.id, head);
  if (stop?.kind === "off_head") {
    const waiting = `The work's worktree is at ${short(stop.at)}, not the pull request's head ${short(head)}: waiting for it to be brought there`;
    // Tried again once the agent has changed since (a turn may have moved the worktree).
    if (agent.updatedAt === stop.agentAt) return { inputs: inputs(waiting), restore: false };
  }
  if (stop?.kind === "error" && ctx.now().getTime() - stop.when < GATE_RETRY_MS) {
    return { inputs: inputs(`Couldn't run them (${stop.detail}): trying again`), restore: false };
  }
  ctx.gateRuns.start(ctx, project, item, agent, head, owed);
  const first = ctx.gateRuns.running(item.id, head);
  return { inputs: inputs(first ? `Running ${first}` : null), restore: false };
}

/**
 * What the diff rules find on the pull request's head, read once per head and kept on the item
 * (`FactoryItem.diffRules`). An exact revert isn't read. A revert that isn't exact is read
 * against the exact reverse of the merge it reverts, so only what its agent changed beyond that
 * counts. Null result while GitHub couldn't be read: the check waits and the next pass reads it.
 */
export async function diffRuleStanding(
  ctx: FactoryContext,
  project: Project,
  item: FactoryItem,
  pr: FactoryPr,
  exactRevert: boolean,
): Promise<{ item: FactoryItem; inputs: DiffRuleInputs }> {
  const head = pr.headSha;
  const known = item.diffRules;
  if (!head) return { item, inputs: { result: null, allowances: item.allowances } };
  if (known?.head === head && Boolean(known.exactRevert) === exactRevert) {
    return { item, inputs: { result: known, allowances: item.allowances } };
  }
  const at = ctx.now().toISOString();
  let result: DiffRulesResult | null = null;
  if (exactRevert) {
    result = { head, findings: [], unchecked: [], partial: false, exactRevert: true, at };
  } else {
    try {
      result = await readDiffRules(ctx, project, item, pr, head, at);
    } catch (error) {
      ctx.log?.(`factory: diff rules of ${item.id}: ${errorMessage(error)}`);
    }
  }
  if (!result) return { item, inputs: { result: null, allowances: item.allowances } };
  const read = result;
  const next = ctx.store.updateItem(item.id, (i) => ({ ...i, diffRules: read }), { touch: false });
  return { item: next, inputs: { result: read, allowances: next.allowances } };
}

async function readDiffRules(
  ctx: FactoryContext,
  project: Project,
  item: FactoryItem,
  pr: FactoryPr,
  head: string,
  at: string,
): Promise<DiffRulesResult | null> {
  const patches = await ctx.github.prPatches(project.id, pr.ref.number, head);
  if (!patches) return null;
  // A revert restores lines that were reviewed: only what differs from the exact reverse counts.
  const original = item.source === "revert" && item.revertOf ? ctx.store.item(item.revertOf) : null;
  const merged = original?.mergeSha
    ? await ctx.github.mergePatches(project.id, original.mergeSha)
    : null;
  const found = diffRules(patches.files, {
    complete: patches.complete,
    ...(merged?.complete ? { expected: reversePatches(merged.files) } : {}),
  });
  return { head, ...found, at };
}
