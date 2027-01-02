import { type OverviewAnalysis, OverviewResponse } from "@codefactory/contracts";
import { and, count, eq, gte, inArray, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import { githubPrs } from "../db/schema";

/** How far back Home counts merged pull requests. */
const MERGED_DAYS = 30;

/**
 * Where every project stands, for Home (`GET /api/overview`): counts from the pull requests the
 * server already keeps and the project's Product Studio record, never a call to GitHub.
 */
export function buildOverview(deps: {
  db: Db;
  projectIds: string[];
  /** The project's analysis, or null when Studio is off or unused there. */
  analysis: (projectId: string) => OverviewAnalysis | null;
  now?: () => Date;
}): OverviewResponse {
  const now = deps.now?.() ?? new Date();
  const since = new Date(now.getTime() - MERGED_DAYS * 86_400_000).toISOString();
  const tally = (where: SQL | undefined) =>
    new Map(
      deps.db
        .select({ projectId: githubPrs.projectId, n: count() })
        .from(githubPrs)
        .where(where)
        .groupBy(githubPrs.projectId)
        .all()
        .map((r) => [r.projectId, r.n]),
    );
  const open = tally(inArray(githubPrs.state, ["open", "draft"]));
  const merged = tally(and(eq(githubPrs.state, "merged"), gte(githubPrs.mergedAt, since)));
  return OverviewResponse.parse({
    projects: deps.projectIds.map((projectId) => ({
      projectId,
      analysis: deps.analysis(projectId),
      prs: { open: open.get(projectId) ?? 0, merged: merged.get(projectId) ?? 0 },
    })),
  });
}
