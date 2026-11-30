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
 * its rounds ran out, or a round changed nothing. The person hears through one inbox item per
 * session, with the failing checks and the end of their output. It is closed once the session's
 * checks run again. There is no counter and nothing pauses: those belong to the factory loop,
 * which handles its own sessions' stops (no item is raised for them).
 */

/** The id of a session's item: one per session, replaced by a later stop. */
export function checksStoppedInboxId(sessionId: string): string {
  return `inbox:${sessionId}:checks-stopped`;
}

/** Characters of failing output the item quotes, all checks together. */
const BODY_LIMIT = 4_000;

/** A check's name as views show it, in code. */
const named = (c: CheckResult) => `\`${gateName(c)}\``;

/** "failed (exit 1)", "timed out". */
function ending(c: CheckResult): string {
  return c.status === "timed_out" ? "timed out" : `failed (exit ${c.exitCode ?? "?"})`;
}

/**
 * What the item says: each of the session's own failing checks, how it ended and the end of its
 * output. Checks that fail on the default branch too are named apart: they aren't the session's.
 */
export function checksStoppedBody(data: CheckRunData): string {
  const own = failingChecks(data).filter((c) => !c.onBase);
  const inherited = failingChecks(data).filter((c) => c.onBase);
  const lines: string[] = [
    data.unchanged
      ? "The last round changed nothing, so the checks would fail the same way. CodeFactory stopped sending them back."
      : `The checks still fail after ${data.maxRounds} ${data.maxRounds === 1 ? "round" : "rounds"}. CodeFactory stopped sending them back.`,
    "Send the session a message to go on (that starts the rounds again), or fix it yourself.",
  ];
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
  return lines.join("\n");
}

/** The item's title: how many of the session's own checks fail. */
export function checksStoppedTitle(
  session: Pick<Session, "title" | "purpose">,
  data: CheckRunData,
): string {
  const own = failingChecks(data).filter((c) => !c.onBase).length;
  const what = own === 1 ? "1 check still fails" : `${own} checks still fail`;
  return `${what}: ${session.title ?? session.purpose}`;
}

/** Raise (or replace) the session's item. Nothing for a factory session. */
export function raiseChecksStopped(
  inbox: InboxService,
  session: Session,
  data: CheckRunData,
  now = new Date(),
): void {
  if (isFactorySession(session)) return;
  // Only checks that fail on the default branch too: nothing here is the session's to fix.
  if (failingChecks(data).every((c) => c.onBase)) return;
  const at = now.toISOString();
  const id = checksStoppedInboxId(session.id);
  inbox.put({
    id,
    kind: "checks_stopped",
    status: "open",
    priority: "normal",
    notify: "failure",
    title: checksStoppedTitle(session, data),
    body: checksStoppedBody(data),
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
