import type { EventEnvelope, OverviewStepKey, ProjectOverview } from "@codefactory/contracts";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useClient } from "./api";

const KEY = ["overview"] as const;

/** What moves a project's overview: its product analysis, and its pull requests. */
const EVENTS = new Set<string>([
  "studio.doc.updated",
  "pr.opened",
  "pr.updated",
  "pr.merged",
  "pr.closed",
]);

export function invalidateOverview(queryClient: QueryClient, env: EventEnvelope): void {
  if (EVENTS.has(env.type)) void queryClient.invalidateQueries({ queryKey: KEY });
}

/** Where every project stands, for Home. Read again every few seconds while an analysis runs. */
export function useOverview() {
  const client = useClient();
  return useQuery({
    queryKey: KEY,
    queryFn: () => client.getOverview(),
    refetchInterval: (q) =>
      q.state.data?.projects.some((p) => p.analysis?.working) ? 5_000 : false,
  });
}

export const STEP_LABEL: Record<OverviewStepKey, string> = {
  discovery: "Discovery",
  gaps: "Gap analysis",
  decisions: "Decisions",
  backlog: "Backlog",
};

/** The studio page each step opens. */
export const STEP_PAGE = {
  discovery: "current",
  gaps: "synthesize",
  decisions: "review",
  backlog: "backlog",
} as const satisfies Record<OverviewStepKey, string>;

/** How much of the product is built, partly built counting half; null before it is known. */
export function builtPercent(p: ProjectOverview): number | null {
  const a = p.analysis;
  const all = a ? a.built + a.partial + a.missing : 0;
  return a && all > 0 ? Math.round(((a.built + a.partial / 2) / all) * 100) : null;
}

/** Where the project's analysis is, in a few words. */
export function analysisLine(p: ProjectOverview): string {
  const a = p.analysis;
  if (!a) return "Not analysed yet";
  const by =
    a.areas && a.areas.done < a.areas.total ? `, ${a.areas.done} of ${a.areas.total} areas` : "";
  const now = a.steps.find((s) => s.state === "now")?.key;
  if (a.working) return now === "discovery" ? "Reading what exists" : "Finding the gaps";
  if (a.decisions > 0) return `${a.decisions} to decide${by}`;
  if (a.ready > 0) return `${a.ready} ready to send`;
  if (a.areas && by) return `${a.areas.done} of ${a.areas.total} areas analysed`;
  if (now === "discovery") return "Finish discovery";
  if (now === "gaps") return "Ready to find gaps";
  return "Up to date";
}
