import {
  type ContextImport,
  isActiveImportState,
  isActiveSession,
  type Session,
} from "@codefactory/contracts";
import { errorMessage } from "../../errors";
import { type ImportContext, isDead, mutate } from "./context";
import { openSlots, runningSlots, slotKey } from "./control";
import { nudgeText, recheckText, reviseText } from "./prompts";
import { failureOf, isProviderFailure, sendStage, startStage, stopStage } from "./sessions";
import { attachRun, halt, runEnded, type SlotRef, slotAttempts, slotSession } from "./steps";
import { budgetReached, refreshInbox, spendOf } from "./view";

/**
 * One step of a site import (§12.7), run by server code whenever one of its sessions changes
 * and on a slow timer: stop at the budget, settle the sessions that ended, then hand the work
 * that waits to free agents. Everything it decides comes from the stored import and the
 * sessions' rows, so the step after a restart is the same step.
 */

/** A session that went quiet without a new turn is given this long before it counts as ended. */
const QUIET_GRACE_MS = 60_000;
/** The longest one stage session may work on its slot; one that waits on a person is left alone. */
export const RUN_MAX_MS = 30 * 60_000;

/** How a slot's session stands. */
type RunState = "working" | "ended" | "overdue";

function runState(
  ctx: ImportContext,
  session: Session | undefined,
  run: { turns: number; since: string },
): RunState {
  const age = ctx.now().getTime() - Date.parse(run.since);
  if (session && isActiveSession(session)) {
    return age > RUN_MAX_MS && session.status !== "waiting" ? "overdue" : "working";
  }
  if (isDead(session)) return "ended";
  // Between turns: it has ended once it ran a turn on this work, or stayed quiet too long.
  const ranTurn = session ? ctx.repo.turnCount(session.id) > run.turns : false;
  return ranTurn || age > QUIET_GRACE_MS ? "ended" : "working";
}

/** Stop every session of the import that is still at work. */
async function stopAll(ctx: ImportContext, imp: ContextImport): Promise<void> {
  for (const id of imp.sessionIds) await stopStage(ctx, id);
}

/** Stop the import where it is, with its sessions, and tell the person. */
export async function haltImport(
  ctx: ImportContext,
  importId: string,
  state: "stopped" | "failed",
  reason: string,
): Promise<ContextImport | undefined> {
  const halted = mutate(ctx, importId, (imp) => halt(imp, state, reason, ctx.now()));
  if (!halted) return undefined;
  await stopAll(ctx, halted);
  refreshInbox(ctx, halted);
  return halted;
}

/**
 * The slots whose session ended without its result: counted, and opened again or failed
 * (`runEnded`). Returns the reason to fail the whole import when a session failed because of
 * its provider (not signed in, too old, at its usage limit): every other one would too.
 */
async function settleRuns(ctx: ImportContext, importId: string): Promise<string | null> {
  const imp = ctx.store.find(importId);
  if (!imp) return null;
  for (const { ref, run } of runningSlots(imp)) {
    const session = ctx.repo.find(run.sessionId)?.session;
    const state = runState(ctx, session, run);
    if (state === "working") continue;
    if (state === "overdue") {
      ctx.log?.(`context import ${imp.id}: ${slotKey(ref)} ran over its time; stopping it`);
      await stopStage(ctx, run.sessionId);
    }
    const ended = ctx.repo.find(run.sessionId)?.session;
    const failure = ended ? failureOf(ctx, ended) : null;
    if (isProviderFailure(failure)) {
      const name = ctx.providers().find((p) => p.id === imp.provider)?.displayName ?? imp.provider;
      return `${name} can't run the import: ${failure?.message ?? "it failed"}`.slice(0, 600);
    }
    const why = state === "overdue" ? "it ran over its time" : (failure?.message ?? null);
    mutate(ctx, importId, (current) => {
      // The result arrived meanwhile, or another session has the slot: nothing ended.
      const still = runningSlots(current).some(
        (r) => slotKey(r.ref) === slotKey(ref) && r.run.sessionId === run.sessionId,
      );
      return still ? runEnded(current, ref, { dead: isDead(ended), why }, ctx.now()) : current;
    });
  }
  return null;
}

/** What a live session is told when its slot's work comes (back) to it. */
function handover(imp: ContextImport, ref: SlotRef): string {
  const topic = "topicId" in ref ? imp.topics.find((t) => t.id === ref.topicId) : undefined;
  const fresh = slotAttempts(imp, ref) === 0 && topic?.round === 1;
  if (fresh && ref.stage === "write" && topic?.check?.verdict === "fail") {
    return reviseText(topic.check.findings);
  }
  if (fresh && ref.stage === "check") return recheckText();
  return nudgeText(ref);
}

/** Sessions of the import holding an agent slot right now. */
function busyCount(ctx: ImportContext, imp: ContextImport): number {
  if (imp.sessionIds.length === 0) return 0;
  return ctx.repo.list({ ids: imp.sessionIds }).filter(isActiveSession).length;
}

/**
 * Hand one waiting slot to an agent: the live session that already has the work gets a message
 * (the checker's findings, a re-check, or a nudge); otherwise a new session starts with the
 * stage's brief. Returns whether a free agent slot was used.
 */
async function fill(ctx: ImportContext, importId: string, ref: SlotRef): Promise<boolean> {
  const imp = ctx.store.find(importId);
  if (!imp || !openSlots(imp).some((s) => slotKey(s) === slotKey(ref))) return false;
  const known = slotSession(imp, ref);
  const live = known ? ctx.repo.find(known)?.session : undefined;
  try {
    if (live && !isDead(live)) {
      // Counted before the message: the turn it starts is one more.
      const turns = ctx.repo.turnCount(live.id);
      await sendStage(ctx, live.id, handover(imp, ref));
      mutate(ctx, importId, (current) => attachRun(current, ref, live.id, turns, ctx.now()));
      return !isActiveSession(live);
    }
    const sessionId = await startStage(ctx, imp, ref);
    const turns = ctx.repo.turnCount(sessionId);
    const next = mutate(ctx, importId, (current) =>
      attachRun(current, ref, sessionId, turns, ctx.now()),
    );
    // The import stopped or moved on while the session was starting: nothing is left for it.
    const attached = next && runningSlots(next).some((r) => r.run.sessionId === sessionId);
    if (!attached) await stopStage(ctx, sessionId);
    return true;
  } catch (error) {
    const why = errorMessage(error);
    ctx.log?.(`context import ${imp.id}: ${slotKey(ref)} did not start: ${why}`);
    mutate(ctx, importId, (current) => runEnded(current, ref, { dead: true, why }, ctx.now()));
    return false;
  }
}

/** Archive the sessions of an import that has nothing left for them to do. */
function archiveSessions(ctx: ImportContext, imp: ContextImport): void {
  if (!ctx.archive) return;
  for (const id of imp.sessionIds) {
    const session = ctx.repo.find(id)?.session;
    if (!session || session.archivedAt || isActiveSession(session)) continue;
    void ctx
      .archive(id)
      .catch((error: unknown) =>
        ctx.log?.(`context import ${imp.id}: archiving ${id}: ${errorMessage(error)}`),
      );
  }
}

/**
 * One step of the import. One that is stopped or failed is left as it is, and a finished one
 * only has its sessions archived: it usually finishes inside a tool call (the last check),
 * while that session is still in its turn.
 */
export async function runImportTick(ctx: ImportContext, importId: string): Promise<void> {
  const before = ctx.store.find(importId);
  if (!before) return;
  if (!isActiveImportState(before.state)) {
    if (before.state === "finished") archiveSessions(ctx, before);
    return;
  }

  const over = budgetReached(spendOf(ctx, before), before.request.budget);
  if (over) {
    ctx.log?.(`context import ${importId}: stopped at its budget (${over})`);
    await haltImport(ctx, importId, "stopped", `Budget reached: ${over}`);
    return;
  }

  const providerFailed = await settleRuns(ctx, importId);
  if (providerFailed) {
    await haltImport(ctx, importId, "failed", providerFailed);
    return;
  }

  const settled = ctx.store.find(importId);
  if (settled && isActiveImportState(settled.state)) {
    let free = settled.request.maxAgents - busyCount(ctx, settled);
    for (const ref of openSlots(settled)) {
      if (free <= 0) break;
      if (await fill(ctx, importId, ref)) free--;
    }
  }

  const after = ctx.store.find(importId);
  if (!after) return;
  if (after.state !== before.state) refreshInbox(ctx, after);
  if (after.state === "finished") archiveSessions(ctx, after);
}
