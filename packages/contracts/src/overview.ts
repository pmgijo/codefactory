import { z } from "zod";
import { Id } from "./common";

/**
 * Where every project stands, in one light read for Home (`GET /api/overview`): how far its
 * product analysis has got, how much of the product is built, and what its pull requests show
 * of the building. Counts only, so it stays small with many projects.
 */

/** Product Studio's four steps, in order. */
export const OverviewStepKey = z.enum(["discovery", "gaps", "decisions", "backlog"]);
export type OverviewStepKey = z.infer<typeof OverviewStepKey>;

export const OverviewStep = z.object({
  key: OverviewStepKey,
  /** `now`: the first step not done yet. */
  state: z.enum(["done", "now", "todo"]),
});
export type OverviewStep = z.infer<typeof OverviewStep>;

const Count = z.int().nonnegative();

export const OverviewAnalysis = z.object({
  steps: z.array(OverviewStep).length(4),
  /** True while the studio's agents work on it. */
  working: z.boolean(),
  /** The product's capabilities by how far they are built; all zero before the code is read. */
  built: Count,
  partial: Count,
  missing: Count,
  /** Gaps waiting for the person's yes or no. */
  decisions: Count,
  /** Accepted stories not sent to the factory yet. */
  ready: Count,
  /** Areas taken through a gap analysis, when the product is worked through by area; else null. */
  areas: z.object({ done: Count, total: Count }).nullable().default(null),
});
export type OverviewAnalysis = z.infer<typeof OverviewAnalysis>;

export const ProjectOverview = z.object({
  projectId: Id,
  /** Null when Product Studio is off or was never used on the project. */
  analysis: OverviewAnalysis.nullable(),
  /** Pull requests: drafts and open ones now, and those merged in the last 30 days. */
  prs: z.object({ open: Count, merged: Count }),
});
export type ProjectOverview = z.infer<typeof ProjectOverview>;

export const OverviewResponse = z.object({ projects: z.array(ProjectOverview) });
export type OverviewResponse = z.infer<typeof OverviewResponse>;
