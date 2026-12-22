import {
  type FactoryItem,
  interviewHeld,
  type Session,
  specHeld,
  turnGates,
} from "@codefactory/contracts";
import { conflict } from "../errors";
import type { FactoryContext } from "./context";

/**
 * Turn gates for builders (§10.1): the project's `turn` gates run in the builder's session
 * through the checks loop (§9 Gates). This is the factory's side of it: when gates run, what the
 * building step does while they run or fail, and when a pull request may open.
 */

/** Whether the session keeps going until its turn gates pass. */
function gated(s: Session): boolean {
  return Boolean(s.checks?.untilPass) && turnGates(s.checks?.commands ?? []).length > 0;
}

/** The item a session builds, while it is being built. */
function buildingItem(ctx: FactoryContext, s: Session): FactoryItem | undefined {
  if (!s.projectId) return undefined;
  return ctx.store.items(s.projectId, ["building"]).find((i) => i.builderSessionId === s.id);
}

/**
 * Whether an item's builder is changing code yet. Not while it still reproduces or analyzes, or
 * while its spec waits for a person or is being revised: those turns change nothing worth checking.
 */
export function changesCode(item: FactoryItem): boolean {
  if (specHeld(item) || interviewHeld(item)) return false;
  // A planned feature's analyst proposes its parts first: no code yet (§10.1 Plan).
  if (item.investigation?.outcome === "plan" && (!item.plan || item.plan.phase === "proposed"))
    return false;
  if (item.source === "revert") return true;
  if (item.type === "bug" || item.type === "feature") return item.investigation !== null;
  return true;
}

/**
 * Whether gates run after a turn of this session (the checks loop's `runsAfterTurn`). Only a
 * builder that isn't changing code yet says no; every other session's gates run.
 */
export function gatesRunAfterTurn(ctx: FactoryContext, s: Session): boolean {
  const item = buildingItem(ctx, s);
  return item ? changesCode(item) : true;
}

/**
 * Where an idle builder's turn gates stand, for the building step:
 * - `checking`: a run, or the message with its failures, is in flight;
 * - `fixing`: its own gates failed and the rounds aren't used up, so the next round is the
 *   checks loop's to send. The factory sends nothing: its message would start the count again;
 * - `capped`: they still fail at the round cap;
 * - null: nothing of the gates stands in the way.
 */
export type GateHold = "checking" | "fixing" | "capped";

export function gateHold(ctx: FactoryContext, s: Session): GateHold | null {
  if (!gated(s)) return null;
  if (ctx.checkRuns?.isRunning(s.id)) return "checking";
  const failing = (s.checks?.lastRun?.failing.length ?? 0) > 0;
  if (!failing) return null;
  if (s.checks?.capReached) return "capped";
  // The round's message waits in the session's queue or is on its way to the runner.
  if (ctx.sessions.hasPendingMessage(s.id)) return "checking";
  return "fixing";
}

/** "Lint, Types" with what failed, for the reason of an item that stops at the cap. */
export function cappedReason(s: Session): string {
  const last = s.checks?.lastRun;
  const rounds = s.checks?.round ?? 0;
  const after = rounds > 0 ? ` after ${rounds} fix round${rounds === 1 ? "" : "s"}` : "";
  const why = s.checks?.repeated
    ? " (they failed the same way two rounds in a row, so it stopped early)"
    : s.checks?.escalated
      ? " (the last round ran on the next tier up)"
      : s.checks?.escalationSkipped
        ? " (no tier above its own is set, so it did not escalate)"
        : "";
  return `The gates still fail${after}${why}: ${last?.detail ?? last?.failing.join(", ") ?? "unknown"}`;
}

/**
 * Before `create_pull_request`: refuses a builder whose last gate run that actually ran ended
 * with one of its own gates failing (409 `gates_failing`), naming the gate. A session without
 * turn gates, or whose loop is off, is never refused; a turn that changed nothing ran no gates,
 * so the run before it decides; a gate that fails on the default branch too isn't counted.
 */
export function assertGatesAllowPr(s: Session): void {
  if (!gated(s)) return;
  const failing = s.checks?.lastRun?.failing ?? [];
  if (failing.length === 0) return;
  const names = failing.join(", ");
  const verb = failing.length === 1 ? "fails" : "fail";
  const it = failing.length === 1 ? "it" : "them";
  throw conflict(
    `${names} still ${verb} after your last turn. Fix ${it} and end your turn; CodeFactory runs the gates again, and you open the pull request once they pass.`,
    "gates_failing",
  );
}
