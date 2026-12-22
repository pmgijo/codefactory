import {
  CHECK_MESSAGE_TAIL,
  type CheckResult,
  type CheckRunData,
  gateName,
  type Session,
} from "@codefactory/contracts";
import { isFactorySession } from "../factory/starter";
import type { InboxService } from "../inbox-service";
import { failingChecks } from "./checks";

/**
 * A session that keeps going until checks pass stopped with checks still failing (§9 Gates):
 * its rounds ran out, a round changed nothing, or the checks failed the same way two rounds in a
 * row. The person hears through one inbox item per
 * session, with the failing checks and the end of their output. When the only checks still
 * failing fail on the default branch too, the item says that and does not blame the session.
 * It is closed once the session's checks run again. There is no counter and nothing pauses:
 * those belong to the factory loop, which handles its own sessions' stops (no item is raised
 * for them).
 */

/** The id of a session's item: one per session, replaced by a later stop. */
export function checksStoppedInboxId(sessionId: string): string {
  return `inbox:${sessionId}:checks-stopped`;
}

/** Characters of failing output the item quotes, all checks together. */
const BODY_LIMIT = 4_000;
/** Characters of the agent's last message the item quotes, for what it was trying. */
const TRIED_LIMIT = 500;

/** A check's name as views show it, in code. */
const named = (c: CheckResult) => `\`${gateName(c)}\``;

/** "failed (exit 1)", "timed out". */
function ending(c: CheckResult): string {
  return c.status === "timed_out" ? "timed out" : `failed (exit ${c.exitCode ?? "?"})`;
}

/** Why the rounds ended, in one line. */
function stopLine(data: CheckRunData): string {
  if (data.unchanged) {
    return "The last round changed nothing, so the checks would fail the same way. CodeFactory stopped sending them back.";
  }
  if (data.repeated) {
    return "The checks failed the same way two rounds in a row, so another round would likely repeat it. CodeFactory stopped sending them back.";
  }
  return `The checks still fail after ${data.maxRounds} ${data.maxRounds === 1 ? "round" : "rounds"}. CodeFactory stopped sending them back.`;
}

/**
 * What the item says: why the rounds ended, what the agent last said it did (`lastMessage`), and
 * each of the session's own failing checks, how it ended and the end of its output. Checks that
 * fail on the default branch too are named apart: they aren't the session's.
 */
export function checksStoppedBody(
  data: CheckRunData,
  unguarded = false,
  lastMessage: string | null = null,
): string {
  const own = failingChecks(data).filter((c) => !c.onBase);
  const inherited = failingChecks(data).filter((c) => c.onBase);
  if (own.length === 0 && inherited.length > 0) return onBaseOnlyBody(inherited);
  const lines: string[] = [
    stopLine(data),
    "Send the session a message to go on (that starts the rounds again), or fix it yourself.",
  ];
  const tried = lastMessage?.replace(/\s+/g, " ").trim();
  if (tried) {
    const quote = tried.length > TRIED_LIMIT ? `${tried.slice(0, TRIED_LIMIT)}…` : tried;
    lines.push("", `What the agent last said it did: ${quote}`);
  }
  let budget = BODY_LIMIT;
  for (const c of own) {
    lines.push("", `${named(c)} ${ending(c)}.`);
    const output = (c.output ?? "").trim();
    const take = Math.min(CHECK_MESSAGE_TAIL, Math.max(0, budget));
    const tail = take > 0 ? output.slice(-take) : "";
    if (!tail) continue;
    budget -= tail.length;
    // A fence longer than any run of backticks in the output, so the output can't close it.
    const fence = "`".repeat(Math.max(3, ...[...tail.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    lines.push(fence, tail, fence);
  }
  if (inherited.length > 0) {
    lines.push(
      "",
      `Also failing, on the default branch too (not this session's): ${inherited.map(named).join(", ")}.`,
    );
  }
  if (unguarded) lines.push("", UNGUARDED_NOTE);
  return lines.join("\n");
}

/**
 * Said when the default branch couldn't be checked for this session (a project that isn't on
 * GitHub, in Docker or on another runner, or a branch that couldn't be read): a check that fails
 * here may fail there too, so it may not be the session's own.
 */
export const UNGUARDED_NOTE =
  "The default branch couldn't be checked for this session, so a failing check may not be its own: it may fail on the default branch too. Run it there before sending the session back to fix it.";

/**
 * What the item says when every failing check fails on the default branch too: the session
 * didn't cause any of them and has nothing to fix, so it is not told to go on.
 */
function onBaseOnlyBody(inherited: CheckResult[]): string {
  const one = inherited.length === 1;
  return [
    `${one ? "The check that still fails also fails" : "The checks that still fail also fail"} on the default branch, so ${one ? "it isn't" : "they aren't"} this session's to fix. CodeFactory stopped sending ${one ? "it" : "them"} back.`,
    "Fix the default branch first. A message to the session then runs its checks again.",
    "",
    ...inherited.map((c) => `${named(c)} ${ending(c)}, on the default branch too.`),
  ].join("\n");
}

/**
 * The item's title: how many of the session's own checks fail, or, when none of the failing
 * checks is its own, how many fail on the default branch.
 */
export function checksStoppedTitle(
  session: Pick<Session, "title" | "purpose">,
  data: CheckRunData,
): string {
  const failing = failingChecks(data);
  const own = failing.filter((c) => !c.onBase).length;
  const name = session.title ?? session.purpose;
  if (own === 0 && failing.length > 0) {
    const n = failing.length;
    return `${n === 1 ? "1 check fails" : `${n} checks fail`} on the default branch: ${name}`;
  }
  const what = own === 1 ? "1 check still fails" : `${own} checks still fail`;
  return `${what}: ${name}`;
}

/** Raise (or replace) the session's item. Nothing for a factory session. */
export function raiseChecksStopped(
  inbox: InboxService,
  session: Session,
  data: CheckRunData,
  now = new Date(),
  /** The default branch couldn't be checked (`LastCheckRun.unguarded`). */
  unguarded = false,
  /** The agent's last message, for what it was trying. */
  lastMessage: string | null = null,
): void {
  if (isFactorySession(session)) return;
  // Nothing failing: there is nothing to say. When every failing check fails on the default
  // branch too, the item still goes out, and says that instead of blaming the session.
  if (failingChecks(data).length === 0) return;
  const at = now.toISOString();
  const id = checksStoppedInboxId(session.id);
  inbox.put({
    id,
    kind: "checks_stopped",
    status: "open",
    priority: "normal",
    notify: "failure",
    title: checksStoppedTitle(session, data),
    body: checksStoppedBody(data, unguarded, lastMessage),
    projectId: session.projectId,
    sessionId: session.id,
    threadId: null,
    itemId: null,
    requestId: null,
    issue: session.issue ?? null,
    pr: null,
    automationRunId: null,
    createdAt: inbox.find(id)?.createdAt ?? at,
    updatedAt: at,
    resolvedAt: null,
    resolution: null,
  });
}

/** The session's checks run again: its open item, if any, no longer says how things stand. */
export function settleChecksStopped(inbox: InboxService, sessionId: string): void {
  const item = inbox.find(checksStoppedInboxId(sessionId));
  if (item?.status !== "open") return;
  inbox.close(item, "resolved", { by: "codefactory", note: "The session's checks ran again" });
}
