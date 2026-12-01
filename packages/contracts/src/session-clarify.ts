import { z } from "zod";
import type { Project } from "./entities/project";
import type { Session } from "./entities/session";
import type { ClarifyStanding } from "./flow-standings";
import { ItemStatus } from "./items";

/**
 * Clarify for a person's session (§16.4, gated flows §16.5): in an Assisted or Manual GitHub
 * project, a session that starts from an issue is told to ask the person what the issue left
 * unsaid, in one question, before it builds. Whether the issue is a feature, a bug or mechanical
 * is the agent's call and nothing records it, so the rail reads only what is recorded: the
 * session's origin, its question cards and its file changes. Never the model's prose.
 */

/**
 * Whether Clarify applies to a session: it starts from an issue, in a GitHub project in Assisted
 * or Manual mode. The system prompt's Clarify rule and the session rail both read this, so the
 * rail shows the step exactly where the agent was told to clarify.
 */
export function clarifyApplies(
  session: Partial<Pick<Session, "issue">>,
  project: Pick<Project, "kind" | "autonomyMode"> | null | undefined,
): boolean {
  if (!session.issue || project?.kind !== "github") return false;
  return project.autonomyMode === "assisted" || project.autonomyMode === "manual";
}

/**
 * The agent's first question to the person, when it came before any recorded file change: a
 * `user_question` item of the session that isn't an MCP server's form.
 */
export const SessionClarifyQuestion = z.object({
  /** The question card's status: `in_progress` while it waits for an answer. */
  status: ItemStatus,
  /** Who answered it, once answered: the person, or the project's PM. Null otherwise. */
  decidedBy: z.enum(["user", "pm"]).nullable(),
  /** A file change was recorded after the question was asked. */
  changedAfter: z.boolean(),
});
export type SessionClarifyQuestion = z.infer<typeof SessionClarifyQuestion>;

/**
 * `GET /api/sessions/:id/clarify`: what the session's record says about its Clarify. A file change
 * is a completed file edit with at least one changed file; the order is the items' recorded time.
 */
export const SessionClarify = z.object({
  /** The first question, when it came before any file change; null when there was none. */
  question: SessionClarifyQuestion.nullable(),
  /** A file change was recorded before any question was asked. */
  changedFirst: z.boolean(),
});
export type SessionClarify = z.infer<typeof SessionClarify>;

/**
 * Where a session's Clarify stands, for its rail. `hasPr`: the session has a pull request, which
 * means its code changed even where no file edit was recorded (a change made by a command).
 * - no question yet: Working ("No question asked yet") until a change, then Skipped;
 * - the question is open: Waiting for the person, or Passed on an assumption once code changed
 *   while it stayed open;
 * - answered: Passed; declined, cancelled or failed: Skipped.
 */
export function sessionClarifyStanding(record: SessionClarify, hasPr: boolean): ClarifyStanding {
  const q = record.question;
  if (!q) {
    if (record.changedFirst || hasPr) {
      return { state: "skipped", detail: "Built without a question" };
    }
    return { state: "working", detail: "No question asked yet" };
  }
  if (q.status === "in_progress") {
    if (q.changedAfter || hasPr) {
      return { state: "assumed", detail: "Built while your answer was still open" };
    }
    return { state: "waiting", detail: "Waiting for your answer" };
  }
  if (q.status === "completed") {
    const by = q.decidedBy === "pm" ? "The project manager answered" : "You answered";
    return { state: "passed", detail: by };
  }
  return { state: "skipped", detail: "The question was withdrawn" };
}
