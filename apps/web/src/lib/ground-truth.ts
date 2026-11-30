import type { EventEnvelope } from "@codefactory/contracts";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useClient } from "./api";
import { contextKeys } from "./context";

/** Query keys of the Ground truth page (§12.8). */
export const groundTruthKeys = {
  view: (projectId: string) => ["ground-truth", projectId] as const,
};

/** How often the page reads again while a survey runs: its drafts arrive as files. */
export const SURVEY_REFRESH_MS = 5_000;

/**
 * A project's ground truth changed (`ground_truth.updated`): its page and the project's drafts
 * are read again, so a finished survey's drafts show at once.
 */
export function invalidateGroundTruth(queryClient: QueryClient, env: EventEnvelope): void {
  if (env.type !== "ground_truth.updated") return;
  const projectId = env.payload.groundTruth.projectId;
  void queryClient.invalidateQueries({ queryKey: groundTruthKeys.view(projectId) });
  void queryClient.invalidateQueries({ queryKey: contextKeys.drafts(projectId) });
}

/** The page's data; polled while the survey runs. */
export function useGroundTruth(projectId: string) {
  const client = useClient();
  return useQuery({
    queryKey: groundTruthKeys.view(projectId),
    queryFn: () => client.groundTruth.view(projectId),
    refetchInterval: (query) =>
      query.state.data?.groundTruth.survey?.status === "running" ? SURVEY_REFRESH_MS : false,
  });
}
