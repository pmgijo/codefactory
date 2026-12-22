import { createHash } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import {
  CHECK_MESSAGE_TAIL,
  type CheckResult,
  type CheckRunData,
  gateName,
  type LastCheckRun,
  type ProjectCheck,
  type Session,
} from "@codefactory/contracts";

/**
 * Gate runs (§9 Gates): what the checks loop keeps of a session's last run, and the two rules
 * that keep it from running or repeating for nothing. Pure.
 */

const failing = (c: CheckResult) => c.status === "failed" || c.status === "timed_out";

/** Whether checks run after a turn of this session. */
export type GatePredicate = (session: Session) => boolean;

/** Where a session's failing gates stand on the branch its work started from. */
export interface GateBaseline {
  /** Commands of the gates that fail there too: not the session's to fix. */
  onBase: string[];
  /** Some gate couldn't be read there, so a failure may not be the session's own. */
  unguarded: boolean;
}

/**
 * Reads the baseline of a session's failing gates, asked once a run found failures. Whoever owns
 * the session's work supplies it; null when nobody guards this session.
 */
export type BaselineReader = (
  session: Session,
  failing: ProjectCheck[],
) => Promise<GateBaseline | null>;

/** Mark the results that fail on the base too (`CheckResult.onBase`). */
export function markOnBase(results: readonly CheckResult[], onBase: readonly string[]) {
  return results.map((r) =>
    failing(r) && onBase.includes(r.command) ? { ...r, onBase: true } : r,
  );
}

/** The session's own gates that failed: those that fail on the default branch too are not. */
export function ownFailures(data: CheckRunData): CheckResult[] {
  return data.checks.filter((c) => failing(c) && !c.onBase);
}

/** What a result's gate is called. */
export function resultName(c: Pick<CheckResult, "name" | "command">): string {
  return c.name ?? c.command;
}

/** The results a run starts from: one pending entry per gate, named when the gate has a name. */
export function pendingResults(gates: readonly ProjectCheck[]): CheckResult[] {
  return gates.map((g) => ({
    command: g.command,
    status: "pending",
    exitCode: null,
    ...(g.name ? { name: gateName(g) } : {}),
  }));
}

/** "Lint failed (exit 1); Types timed out". */
function failureDetail(failed: readonly CheckResult[]): string {
  return failed
    .map((c) =>
      c.status === "timed_out"
        ? `${resultName(c)} timed out`
        : `${resultName(c)} failed (exit ${c.exitCode ?? "?"})`,
    )
    .join("; ")
    .slice(0, 1_000);
}

/**
 * A fingerprint of how `failed` failed: each gate's name, how it ended and the end of its output,
 * without colours, numbers or spacing, so a line that moved or a new duration still matches.
 */
export function failureSignature(failed: readonly CheckResult[]): string {
  const text = failed
    .map((c) => {
      const tail = stripVTControlCharacters((c.output ?? "").slice(-CHECK_MESSAGE_TAIL))
        .replace(/\d+/g, "#")
        .replace(/\s+/g, " ")
        .trim();
      return `${resultName(c)}|${c.status}|${tail}`;
    })
    .join("\n");
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/**
 * What the session keeps of a run in which every gate ran: which of its own gates failed, and
 * the checkpoint the run covered.
 */
export function lastRunOf(
  data: CheckRunData,
  opts: { checkpoint: number | null; unguarded?: boolean },
): LastCheckRun {
  const failed = ownFailures(data);
  const covered = opts.checkpoint !== null ? { checkpoint: opts.checkpoint } : {};
  if (failed.length === 0) return { failing: [], ...covered };
  return {
    failing: failed.map(resultName),
    detail: failureDetail(failed),
    signature: failureSignature(failed),
    ...(opts.unguarded ? { unguarded: true } : {}),
    ...covered,
  };
}

/**
 * What a turn that left the worktree as the last run found it means for the checks:
 * - `skip`: that run passed, so there is nothing to check and nothing is shown;
 * - `end`: that run failed and this turn was a round of the loop's own (`round` > 0), so the
 *   checks would fail the same way: the rounds end here, said on a card, and nothing runs;
 * - `run`: someone else started this turn after a failing run (they may have changed something
 *   outside the worktree), so the checks run.
 */
export function unchangedVerdict(last: LastCheckRun, round: number): "skip" | "end" | "run" {
  if (last.failing.length === 0) return "skip";
  return round > 0 ? "end" : "run";
}
