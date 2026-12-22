import { z } from "zod";
import type { AutonomyLevel } from "./common";
import type { AutonomyMode } from "./factory";
import { MAX_PROJECT_CHECKS, ProjectCheck } from "./project-config";

/** Most automatic rounds a session may keep going for. */
export const MAX_CHECK_ROUNDS = 10;
/** Automatic rounds when none is chosen. */
export const DEFAULT_CHECK_ROUNDS = 3;
/** Characters of a check's output kept on its card (the end of it). */
export const CHECK_OUTPUT_LIMIT = 16_000;
/** Characters of one failing check's output quoted to the agent (the end of it). */
export const CHECK_MESSAGE_TAIL = 2_000;
/** Characters of failing output quoted to the agent in one message, all checks together. */
export const CHECK_MESSAGE_LIMIT = 12_000;

/** How many automatic rounds a session keeps going for. */
export const CheckRounds = z.int().min(1).max(MAX_CHECK_ROUNDS);

/**
 * Whether a new session keeps going until checks pass when its start doesn't say (§9 Gates):
 * on in an Assisted project, off in a Manual one, and never at Read-only, where the agent can't
 * fix what fails. The factory modes set it themselves for the sessions they start. It only has
 * an effect in a project with checks. The server applies it and the New session view shows it,
 * from this one rule.
 */
export function checksLoopByDefault(mode: AutonomyMode, autonomy: AutonomyLevel): boolean {
  return mode === "assisted" && autonomy !== "read_only";
}

/**
 * How a session's last check run that actually ran ended (§9 Gates). A turn that left the
 * worktree unchanged runs no checks, so this still says how things stand after it.
 */
export const LastCheckRun = z.object({
  /**
   * Names of the session's own gates that failed; empty when they passed. Gates that fail on the
   * default branch too are left out: they aren't the session's to fix.
   */
  failing: z.array(z.string()).max(MAX_PROJECT_CHECKS),
  /** What failed, in a few lines, for the reason of work that stops on it. */
  detail: z.string().max(1_000).optional(),
  /**
   * The default branch couldn't be read, so a failure here may not be the session's own
   * (§10.1, the default-branch guard).
   */
  unguarded: z.boolean().optional(),
  /**
   * The turn checkpoint the run covered. A later turn that left the worktree as it was then has
   * nothing new to check: after a run that passed, no checks run; after one that failed, a
   * round of the loop's own ends the rounds early. Absent when there was none to note (no git,
   * checkpoints off), and the checks then always run.
   */
  checkpoint: z.int().nonnegative().optional(),
  /**
   * A fingerprint of how the session's own gates failed: their names and the end of their output,
   * with numbers, colours and spacing left out so a moved line or a new duration still matches.
   * The same fingerprint two rounds in a row means the last round didn't change the failure.
   */
  signature: z.string().max(64).optional(),
});
export type LastCheckRun = z.infer<typeof LastCheckRun>;

/**
 * A session's project checks (§9 Project checks). `commands` are frozen when the session is
 * created, read from the project's own folder, never from the session's worktree, so an agent
 * that edits `.codefactory/project.json` can't change what CodeFactory runs for it. `untilPass`
 * ("Keep going until checks pass") runs them after each turn and sends failures back to the
 * agent, at most `maxRounds` times in a row.
 */
export const SessionChecks = z.object({
  /** The project's checks when the session was created, in order. */
  commands: z.array(ProjectCheck),
  /** Run the checks after each turn and continue the session while they fail. */
  untilPass: z.boolean(),
  /** Automatic rounds before CodeFactory stops and leaves the session idle. */
  maxRounds: CheckRounds,
  /**
   * Automatic rounds CodeFactory has sent since the count last started (absent: none). Only a
   * message from someone other than CodeFactory, or switching the loop on, starts it again; turns
   * CodeFactory starts itself (Compact now, an automatic "continue") keep it.
   */
  round: z.int().positive().optional(),
  /**
   * The checks still failed after the last round (`maxRounds`): the loop stopped, and runs no
   * checks after any turn until the count starts again.
   */
  capReached: z.boolean().optional(),
  /**
   * The loop stopped early because the checks failed the same way two rounds in a row
   * (`CheckRunData.repeated`); set with `capReached` and cleared with it.
   */
  repeated: z.boolean().optional(),
  /**
   * A factory builder's one escalation (§15.4 rule 1) was used: at the round cap the loop sent
   * one more round on the next tier up. Set once, so the escalated round that still fails ends
   * at the cap as any other; cleared when the count starts again. Absent: not used.
   */
  escalated: z.boolean().optional(),
  /**
   * The cap was reached on a factory builder whose tiers are in use but none is set above its
   * implementation tier, so there was nothing to escalate to; the stop says so. Cleared when
   * the count starts again. Absent: not the case.
   */
  escalationSkipped: z.boolean().optional(),
  /** How the last run that actually ran ended; absent before the first one. */
  lastRun: LastCheckRun.optional(),
});
export type SessionChecks = z.infer<typeof SessionChecks>;

/** `NoticeItem.code` of a check run's card in the transcript; its `data` is `CheckRunData`. */
export const CHECK_RUN_NOTICE = "check_run";

/** The id of the card for the checks that ran after a turn: one run per turn. */
export function checkRunItemId(turnId: string): string {
  return `checks-${turnId}`;
}

/** Where one check of a run is. */
export const CheckStatus = z.enum([
  "pending",
  "running",
  "passed",
  "failed",
  "timed_out",
  "cancelled",
]);
export type CheckStatus = z.infer<typeof CheckStatus>;

/** One check of a run, as its card shows it. */
export const CheckResult = z.object({
  command: z.string().min(1),
  status: CheckStatus,
  /** Null until it exits, and when it was killed (timed out, cancelled). */
  exitCode: z.int().nullable(),
  durationMs: z.int().nonnegative().optional(),
  /** The end of its combined output, at most `CHECK_OUTPUT_LIMIT` characters. */
  output: z.string().max(CHECK_OUTPUT_LIMIT).optional(),
  /** The output was longer than what is kept. */
  truncated: z.boolean().optional(),
  /** What the gate is called (`ProjectCheck.name`); absent: its command. */
  name: z.string().max(80).optional(),
  /**
   * It fails on the default branch too (§10.1, the default-branch guard), so it isn't the
   * session's to fix: it is left out of what the agent is sent and never counts as a failure.
   */
  onBase: z.boolean().optional(),
});
export type CheckResult = z.infer<typeof CheckResult>;

/**
 * How a check run ended:
 * - `passed`: every check passed, the loop ends;
 * - `continuing`: some failed, CodeFactory sent them to the agent for another round;
 * - `cap_reached`: some still failed after `maxRounds` rounds, or a round changed nothing
 *   (`CheckRunData.unchanged`); the session is left idle;
 * - `stopped`: the user pressed Stop;
 * - `superseded`: a new message arrived, which takes over from the loop;
 * - `interrupted`: the run couldn't finish (CodeFactory restarted, the runner went away, the session
 *   was stopped or archived).
 */
export const CheckRunOutcome = z.enum([
  "passed",
  "continuing",
  "cap_reached",
  "stopped",
  "superseded",
  "interrupted",
]);
export type CheckRunOutcome = z.infer<typeof CheckRunOutcome>;

/**
 * `data` of a check run's card (`NoticeItem` with `code: CHECK_RUN_NOTICE`), added to the turn
 * the checks ran after. The item is `in_progress` while they run and `completed` once the
 * run has its `outcome`.
 */
export const CheckRunData = z.object({
  /** Automatic rounds before this run (`SessionChecks.round` when it started). */
  round: z.int().nonnegative(),
  maxRounds: CheckRounds,
  checks: z.array(CheckResult).min(1),
  /** Set once the run has ended. */
  outcome: CheckRunOutcome.optional(),
  /**
   * With `cap_reached`: the rounds ended early because the round left the worktree as it was
   * when the checks last failed, so they would fail the same way. Nothing ran (§9 Gates).
   */
  unchanged: z.boolean().optional(),
  /**
   * With `cap_reached`: the rounds ended early because the checks failed the same way as after
   * the round before (`LastCheckRun.signature`), so another round would likely repeat it.
   */
  repeated: z.boolean().optional(),
});
export type CheckRunData = z.infer<typeof CheckRunData>;
