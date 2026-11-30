import {
  type DiffRule,
  type DiffRuleFinding,
  type GateResult,
  type GithubPr,
  PR_GATE_REVISES_MAX,
  type Session,
} from "@codefactory/contracts";
import type { InboxService } from "../inbox-service";

/**
 * What goes back to a session whose pull request's gates fail (§9 Gates on a session's pull
 * request), and the inbox item a person gets once that has been sent often enough.
 */

const RULE: Record<DiffRule, string> = {
  suppression: "a new suppression",
  tests_off: "a test switched off",
  gate_config: "a gate config file changed",
  placeholder: "a placeholder",
};

/** Longest end of a gate's output the message quotes. */
const TAIL = 1_500;

const named = (r: GateResult) => `\`${r.name ?? r.command}\``;
const ended = (r: GateResult) =>
  r.status === "timed_out" ? "timed out" : `failed (exit ${r.exitCode ?? "?"})`;
const where = (f: DiffRuleFinding) => `\`${f.path}${f.line ? `:${f.line}` : ""}\``;

/** A fence longer than any run of backticks in `text`, so the text can't close it. */
function fenced(text: string): string[] {
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return [fence, text, fence];
}

/** The `codefactory` message for the failing gates and findings of the pull request's head. */
export function reviseMessage(
  pr: Pick<GithubPr, "number">,
  head: string,
  gates: readonly GateResult[],
  findings: readonly DiffRuleFinding[],
): string {
  const lines = [
    `CodeFactory checked your pull request #${pr.number} at ${head.slice(0, 7)} and it doesn't pass yet. Fix what is listed here and push with \`create_pull_request\`: the new head is checked again.`,
  ];
  for (const r of gates) {
    lines.push("", `${named(r)} ${ended(r)}.`);
    const tail = (r.outputTail ?? "").trim().slice(-TAIL);
    if (tail) lines.push("The end of its output:", ...fenced(tail));
  }
  if (findings.length > 0) {
    lines.push("", "In the lines this pull request changes:");
    for (const f of findings) lines.push(`- ${where(f)}: ${RULE[f.rule]} (\`${f.text}\`)`);
    lines.push(
      "Remove each one, or fix what it hides. If one has to stay, say why in your reply: only a person can allow it.",
    );
  }
  return lines.join("\n");
}

/** The id of a pull request's item: one per pull request. */
export function prGatesInboxId(recordId: string): string {
  return `inbox:pr-gates:${recordId}`;
}

/** Heads in a row failed and were sent back: the person hears, and nothing more is sent. */
export function raiseStillFailing(
  inbox: InboxService,
  recordId: string,
  session: Session,
  pr: GithubPr,
  detail: string | null,
  now: Date,
): void {
  const id = prGatesInboxId(recordId);
  const at = now.toISOString();
  inbox.put({
    id,
    kind: "checks_stopped",
    status: "open",
    priority: "normal",
    notify: "failure",
    title: `Pull request gates still fail: #${pr.number} ${pr.title}`,
    body: [
      `The gates on #${pr.number} failed on ${PR_GATE_REVISES_MAX} heads in a row, each sent back to the session. CodeFactory stopped sending them back.`,
      "Send the session a message to go on, fix it yourself, or allow a finding on the pull request.",
      ...(detail ? ["", detail] : []),
    ].join("\n"),
    projectId: pr.projectId,
    sessionId: session.id,
    threadId: null,
    itemId: null,
    requestId: null,
    issue: session.issue ?? null,
    pr: { number: pr.number, url: pr.url, state: pr.state, title: pr.title },
    automationRunId: null,
    createdAt: inbox.find(id)?.createdAt ?? at,
    updatedAt: at,
    resolvedAt: null,
    resolution: null,
  });
}

/** Nothing fails on the head any more: the item, if open, no longer says how things stand. */
export function settleStillFailing(inbox: InboxService, recordId: string): void {
  const item = inbox.find(prGatesInboxId(recordId));
  if (item?.status !== "open") return;
  inbox.close(item, "resolved", { by: "codefactory", note: "The pull request's gates pass" });
}
