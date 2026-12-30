import type { EvalsView } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { useClient } from "./api";

export const evalsKey = (projectId: string) => ["evals", projectId] as const;

/**
 * A project's evals. Read once, then again every few seconds only while a run is going, so the
 * sidebar's working dot and the Evals page share one cheap read.
 */
export function useEvals(projectId: string, enabled = true) {
  const client = useClient();
  return useQuery<EvalsView>({
    queryKey: evalsKey(projectId),
    queryFn: () => client.studio.evals(projectId),
    enabled,
    refetchInterval: (q) => (q.state.data?.running ? 2_500 : false),
    retry: 1,
  });
}
