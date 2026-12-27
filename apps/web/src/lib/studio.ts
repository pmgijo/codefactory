import type { EventEnvelope } from "@codefactory/contracts";
import type { QueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import { useClient } from "./api";
import { useSnapshotData } from "./queries";

/** Query keys of Product Studio. */
export const studioKeys = {
  view: (projectId: string) => ["studio", projectId] as const,
};

/** A project's Product Studio record changed (`studio.doc.updated`): its view reads again. */
export function invalidateStudio(queryClient: QueryClient, env: EventEnvelope): void {
  if (env.type !== "studio.doc.updated") return;
  void queryClient.invalidateQueries({
    queryKey: studioKeys.view(env.payload.doc.projectId),
    exact: true,
  });
}

/** True when the server runs with Product Studio switched on. */
export function useStudioEnabled(): boolean {
  return useSnapshotData((s) => s.features?.productStudio ?? false, false);
}

export function useStudio(projectId: string) {
  const client = useClient();
  return useQuery({
    queryKey: studioKeys.view(projectId),
    queryFn: () => client.studio.view(projectId),
  });
}
