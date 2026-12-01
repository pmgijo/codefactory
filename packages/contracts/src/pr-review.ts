import { z } from "zod";
import { GithubReview } from "./github";

/**
 * A person's review of a pull request, sent to GitHub as theirs (`POST /api/prs/:id/reviews`):
 * approve, request changes or comment. Only a person sends one: no agent tool reaches the route.
 */

export const PrReviewEvent = z.enum(["approve", "request_changes", "comment"]);
export type PrReviewEvent = z.infer<typeof PrReviewEvent>;

export const SubmitPrReviewRequest = z
  .object({
    event: PrReviewEvent,
    /** What the review says. GitHub needs one to request changes or comment. */
    body: z.string().trim().max(65_000).default(""),
  })
  .refine((r) => r.event === "approve" || r.body.length > 0, {
    message: "Say what needs to change, or what your comment is",
    path: ["body"],
  });
export type SubmitPrReviewRequest = z.infer<typeof SubmitPrReviewRequest>;
export type SubmitPrReviewRequestInit = z.input<typeof SubmitPrReviewRequest>;

/** The review as GitHub recorded it. */
export const SubmitPrReviewResponse = z.object({ review: GithubReview });
export type SubmitPrReviewResponse = z.infer<typeof SubmitPrReviewResponse>;
