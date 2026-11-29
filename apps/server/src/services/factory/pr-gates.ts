import {
  checksOf,
  type FactoryItem,
  GATE_OUTPUT_TAIL_MAX,
  GATE_RESULTS_MAX,
  type GateResult,
  type Project,
  type ProjectCheck,
  prGates,
} from "@codefactory/contracts";
import { readProjectConfig } from "../projects/project-config";

/**
 * The `pr` gates of a factory item (§10.1, Gates on the pull request): the project's checks at
 * the `pr` stage, run once per head pushed to the pull request, in the work's worktree. These
 * are the pure parts: which gates a head still owes, and how results are kept per head on the
 * item (`FactoryItem.gates`). `pr-gate-runs.ts` runs them. A head that only merged the default
 * branch in keeps the results of the head before it.
 */

/** The session id an item's gates run under on the runner: one run per item at a time. */
export function gateRunId(itemId: string): string {
  return `gates:${itemId}`;
}

/** The project's `pr` gates, read from the project's own folder (never a worktree's copy). */
export function projectPrGates(project: Project): ProjectCheck[] {
  return prGates(checksOf(readProjectConfig(project.path)));
}

/** The results recorded for `head`, of the project's gates and of the audit command. */
export function gateResultsAt(item: Pick<FactoryItem, "gates">, head: string | null): GateResult[] {
  return head ? item.gates.filter((r) => r.head === head) : [];
}

/** The gates that have no result on `head` yet. */
export function gatesToRun(
  gates: readonly ProjectCheck[],
  results: readonly GateResult[],
): ProjectCheck[] {
  return gates.filter((g) => !results.some((r) => r.source === "pr" && r.command === g.command));
}

/**
 * The item's results with `added` in: results for the same gate on the same head are replaced,
 * and only the results of `keep` (the current head and the one before it) stay.
 */
export function withGateResults(
  existing: readonly GateResult[],
  added: readonly GateResult[],
  keep: ReadonlyArray<string | null>,
): GateResult[] {
  const heads = new Set(keep.filter((h): h is string => Boolean(h)));
  for (const r of added) heads.add(r.head);
  const same = (a: GateResult, b: GateResult) =>
    a.head === b.head && a.source === b.source && a.command === b.command;
  const kept = existing.filter((r) => heads.has(r.head) && !added.some((a) => same(a, r)));
  return [...kept, ...added].slice(-GATE_RESULTS_MAX);
}

/**
 * The results `head` takes over from `previous`: the head before it, when `head` only merged the
 * default branch in. Each says which head it really ran on.
 */
export function carriedResults(
  existing: readonly GateResult[],
  previous: string,
  head: string,
  at: string,
): GateResult[] {
  if (existing.some((r) => r.head === head)) return [];
  return existing
    .filter((r) => r.head === previous)
    .map((r) => ({ ...r, head, carriedFrom: r.carriedFrom ?? previous, at }));
}

/** What `check.run` answered, as the result of `gate` on `head`. */
export function gateResult(
  gate: ProjectCheck,
  head: string,
  ran: { exitCode: number | null; timedOut: boolean; durationMs: number; output: string },
  at: string,
): GateResult {
  const tail = ran.output.slice(-GATE_OUTPUT_TAIL_MAX);
  return {
    command: gate.command,
    ...(gate.name ? { name: gate.name } : {}),
    kind: gate.kind ?? "other",
    source: "pr",
    head,
    status: ran.timedOut ? "timed_out" : ran.exitCode === 0 ? "passed" : "failed",
    exitCode: ran.timedOut ? null : ran.exitCode,
    durationMs: ran.durationMs,
    ...(tail ? { outputTail: tail } : {}),
    at,
  };
}
