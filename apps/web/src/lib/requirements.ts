import type { BriefView, EventEnvelope } from "@codefactory/contracts";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useClient } from "./api";

/** Query keys of requirements briefs (§12.9). */
export const requirementsKeys = {
  list: (projectId: string) => ["requirements", projectId] as const,
  view: (projectId: string, briefId: string) => ["requirements", projectId, briefId] as const,
  source: (projectId: string, briefId: string, sourceId: string) =>
    ["requirements", projectId, briefId, "source", sourceId] as const,
};

/** How often a brief is read again while its analyst works. */
export const ANALYST_REFRESH_MS = 4_000;

/** A brief changed (`requirements.brief.updated`): its page and the project's list read again. */
export function invalidateRequirements(queryClient: QueryClient, env: EventEnvelope): void {
  if (env.type !== "requirements.brief.updated") return;
  const { projectId, id } = env.payload.brief;
  void queryClient.invalidateQueries({ queryKey: requirementsKeys.list(projectId), exact: true });
  void queryClient.invalidateQueries({
    queryKey: requirementsKeys.view(projectId, id),
    exact: true,
  });
}

export function useBriefs(projectId: string) {
  const client = useClient();
  return useQuery({
    queryKey: requirementsKeys.list(projectId),
    queryFn: () => client.requirements.list(projectId),
  });
}

/** A brief's page data; polled while the analyst works. */
export function useBrief(projectId: string, briefId: string) {
  const client = useClient();
  return useQuery({
    queryKey: requirementsKeys.view(projectId, briefId),
    queryFn: () => client.requirements.view(projectId, briefId),
    refetchInterval: (query) => (query.state.data?.working ? ANALYST_REFRESH_MS : false),
  });
}

/**
 * A change to a brief whose answer is the brief's new view: the page shows it at once. Errors
 * are shown as a toast with the server's message.
 */
/**
 * What a brief's work becomes: Jira tickets when the project is linked to Jira, else GitHub issues.
 */
export function ticketsLabel(view: BriefView): string {
  return view.targets.jira ? "Jira tickets" : "Issues";
}

export function useBriefChange<A>(
  projectId: string,
  briefId: string,
  run: (args: A) => Promise<BriefView>,
  opts: { success?: string } = {},
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (view) => {
      queryClient.setQueryData(requirementsKeys.view(projectId, briefId), view);
      void queryClient.invalidateQueries({
        queryKey: requirementsKeys.list(projectId),
        exact: true,
      });
      if (opts.success) toast.success(opts.success);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  });
}
