import { z } from "zod";

/**
 * What the person looking at a pull request may do with it on GitHub, read from GitHub for the
 * account CodeFactory uses (its repository permission and the repository's merge settings), so
 * the pull request view offers only the actions that would work.
 */

/** A merge method, as GitHub names them. */
export const PrMergeMethod = z.enum(["squash", "merge", "rebase"]);
export type PrMergeMethod = z.infer<typeof PrMergeMethod>;

export const PrViewerAccess = z.object({
  /** The GitHub account CodeFactory acts as; null when it couldn't be read. */
  login: z.string().nullable(),
  /** The account may merge: write access to the repository or more. */
  canMerge: z.boolean(),
  /** The merge methods the repository allows, squash first. Empty: none allowed, or unknown. */
  mergeMethods: z.array(PrMergeMethod),
  /**
   * The account may approve or request changes: it didn't open the pull request (GitHub refuses
   * a review of one's own). Commenting is always possible.
   */
  canReview: z.boolean(),
  /** Why something isn't offered, in one line; null when everything is. */
  note: z.string().nullable(),
});
export type PrViewerAccess = z.infer<typeof PrViewerAccess>;
