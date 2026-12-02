import { z } from "zod";
import { Timestamp } from "./common";

/**
 * Spec first, for a session a person drives (Assisted and Manual, §16.4): before it changes any
 * code the agent writes a short spec and acceptance criteria (`submit_spec`), the person reads
 * and edits them in the session, and approves them (or asks for changes) before it builds. The
 * approved spec is what the session's pull request is reviewed against.
 */

/** Longest spec and criterion a session keeps. */
export const SESSION_SPEC_MAX = 12_000;
export const SESSION_CRITERION_MAX = 500;
export const SESSION_CRITERIA_MAX = 30;

export const SessionSpecCriteria = z
  .array(z.string().trim().min(1).max(SESSION_CRITERION_MAX))
  .min(1)
  .max(SESSION_CRITERIA_MAX);

/**
 * A session's spec.
 * - `waiting`: Spec first is on and the agent hasn't handed one in yet.
 * - `proposed`: the agent handed it in; the person reads, edits, approves or asks for changes.
 * - `changes_requested`: the person asked for changes (`feedback`); the agent revises it.
 * - `approved`: the person approved it (as edited); the agent builds to it.
 */
export const SessionSpec = z.object({
  state: z.enum(["waiting", "proposed", "changes_requested", "approved"]),
  /** The spec in Markdown: what will be built (behaviour, edge cases, what's out of scope). */
  text: z.string().max(SESSION_SPEC_MAX).default(""),
  /** Testable acceptance criteria. Empty only while `waiting`. */
  criteria: z.array(z.string().max(SESSION_CRITERION_MAX)).max(SESSION_CRITERIA_MAX).default([]),
  /** Each hand-in or edit bumps it, so a decision on an older version is refused. */
  version: z.int().nonnegative().default(0),
  /** The person changed the text or the criteria before approving. */
  editedByUser: z.boolean().default(false),
  /** What the person asked to change, with `changes_requested`. */
  feedback: z.string().max(2_000).nullable().default(null),
  updatedAt: Timestamp.nullable().default(null),
  approvedAt: Timestamp.nullable().default(null),
});
export type SessionSpec = z.infer<typeof SessionSpec>;

/** The spec a session starts with when Spec first is on. */
export const WAITING_SPEC: SessionSpec = SessionSpec.parse({ state: "waiting" });

/** What the agent hands in with `submit_spec`. */
export const SessionSpecSubmission = z.object({
  spec: z.string().trim().min(1).max(SESSION_SPEC_MAX),
  acceptanceCriteria: SessionSpecCriteria,
});
export type SessionSpecSubmission = z.infer<typeof SessionSpecSubmission>;

/**
 * `POST /api/sessions/:id/spec`: the person's decision on the spec version they read, with the
 * text and criteria as they edited them. `approve` builds to it; `request_changes` sends the
 * feedback to the agent.
 */
export const SessionSpecDecision = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("approve"),
    version: z.int().nonnegative(),
    text: z.string().trim().min(1).max(SESSION_SPEC_MAX),
    criteria: SessionSpecCriteria,
  }),
  z.object({
    decision: z.literal("request_changes"),
    version: z.int().nonnegative(),
    feedback: z.string().trim().min(1).max(2_000),
  }),
]);
export type SessionSpecDecision = z.infer<typeof SessionSpecDecision>;

/** Whether the session may open its pull request: no spec asked for, or it was approved. */
export function specAllowsBuild(spec: SessionSpec | null | undefined): boolean {
  return !spec || spec.state === "approved";
}

/** The approved spec as the agent and the reviewer read it. */
export function specBrief(spec: Pick<SessionSpec, "text" | "criteria">): string {
  return [
    spec.text.trim(),
    "",
    "Acceptance criteria:",
    ...spec.criteria.map((c, i) => `${i + 1}. ${c}`),
  ].join("\n");
}

/**
 * Whether the agent may hand in a spec with `submit_spec`: a session started with Spec first,
 * and any agent session a person started themselves, so a spec the agent wants approved before it
 * builds reaches the person as the Spec card (Approve, Edit, Request changes) rather than as a
 * chat message nobody can approve. Not sessions the Assistants, Chief, automations or the factory
 * started: nobody is there to approve, and the factory has its own spec approval.
 */
export function mayHandInSpec(session: {
  role: string;
  startedBy: { kind: string };
  spec?: SessionSpec | null;
}): boolean {
  if (session.spec) return true;
  return session.role === "agent" && session.startedBy.kind === "user";
}
