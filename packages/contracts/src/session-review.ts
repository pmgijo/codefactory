import { z } from "zod";
import { Id, ProviderId, Timestamp } from "./common";
import type { AutonomyMode } from "./factory";

/**
 * Reviews of a session outside the factory (§9 Reviewing a session): the review that holds a
 * session while it runs in the session's own folder, the project's switch for the review
 * CodeFactory starts by itself, and what Cancel review answers.
 */

/**
 * Whether CodeFactory reviews a session's pull request by itself in a project that hasn't said
 * (`Project.sessionReview` absent): on in an Assisted project, off everywhere else. The factory
 * modes review their own work in the loop.
 */
export function sessionReviewByDefault(mode: AutonomyMode): boolean {
  return mode === "assisted";
}

/** Whether CodeFactory reviews sessions' pull requests by itself in this project. */
export function sessionReviewOn(project: {
  autonomyMode: AutonomyMode;
  sessionReview?: boolean | undefined;
}): boolean {
  return project.sessionReview ?? sessionReviewByDefault(project.autonomyMode);
}

/**
 * The review that holds a session (`SessionDetail.review`): it runs in the session's own
 * folder, so the session takes no turn until it ends or is cancelled, and messages sent to the
 * session meanwhile are queued.
 */
export const SessionReviewHold = z.object({
  /** The review session. */
  sessionId: Id,
  provider: ProviderId,
  /** CodeFactory started it by itself (the default review of a pull request). */
  auto: z.boolean(),
  startedAt: Timestamp,
});
export type SessionReviewHold = z.infer<typeof SessionReviewHold>;

/**
 * `POST /api/sessions/:id/review/cancel`: the reviews holding the session were stopped
 * (`cancelled`: how many), and its queued messages are delivered.
 */
export const CancelReviewResponse = z.object({ cancelled: z.int().nonnegative() });
export type CancelReviewResponse = z.infer<typeof CancelReviewResponse>;
