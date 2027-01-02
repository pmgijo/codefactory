import type { EventEnvelope, StudioView } from "@codefactory/contracts";
import {
  keepPreviousData,
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";
import { useSnapshotData } from "@/lib/queries";
import { type CodeFactoryClient, useClient } from "./api";

/** Query keys of Product Studio. */
export const studioKeys = {
  view: (projectId: string) => ["studio", projectId] as const,
};

/** Events that can move a handed story along (its issue, pull request or factory item). */
const PROGRESS_EVENTS = new Set<string>([
  "issue.updated",
  "pr.opened",
  "pr.updated",
  "pr.merged",
  "pr.closed",
  "factory.item.updated",
]);

/**
 * A project's Product Studio record changed (`studio.doc.updated`): its view reads again. GitHub
 * and factory events re-read open views too, since a handed story's progress comes from them.
 */
export function invalidateStudio(queryClient: QueryClient, env: EventEnvelope): void {
  if (PROGRESS_EVENTS.has(env.type)) {
    void queryClient.invalidateQueries({ queryKey: ["studio"] });
    return;
  }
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

/** How often the view is read again while the agent drafts or scans. */
export const STUDIO_WORKING_REFRESH_MS = 3_000;

/** True while the agent drafts the vision, a scan runs, or a brainstorm or review waits. */
export function studioWorking(view: StudioView | undefined): boolean {
  if (!view) return false;
  return (
    view.doc.vision.draft?.status === "drafting" ||
    view.doc.scans.some((s) => s.status === "running") ||
    view.doc.sources.some((s) => s.evidence?.status === "reading") ||
    view.doc.codeEvidence?.status === "reading" ||
    view.doc.codebase?.status === "indexing" ||
    view.doc.outline?.status === "running" ||
    view.doc.areaWork.some((w) => w.status === "reading" || w.status === "analysing") ||
    view.doc.currentApp?.status === "reading" ||
    view.legacy.scans.some((s) => s.status === "scanning") ||
    view.doc.legacyCheck?.status === "checking" ||
    view.doc.legacyMatch?.status === "matching" ||
    view.doc.scopeTagging?.status === "tagging" ||
    Boolean(view.doc.scopeTagging?.step) ||
    view.doc.parity.some((p) => p.status === "checking") ||
    view.doc.currentApp?.status === "comparing" ||
    view.doc.signals.some((g) => g.status === "drafting") ||
    view.doc.brainstorms.some((b) => b.rounds.some((r) => r.status === "thinking")) ||
    view.doc.domains.some((d) =>
      d.capabilities.some((c) => c.epics.some((e) => e.review?.status === "reviewing")),
    )
  );
}

/** Whether an answer the person waits for is on its way: about a change, or on the vision. */
const answering = (view: StudioView | undefined) =>
  view !== undefined &&
  (view.doc.changes.some((c) => c.asks.some((a) => a.status === "running")) ||
    view.doc.vision.check?.status === "checking" ||
    (view.doc.vision.talk?.turns.some((t) => t.status === "thinking") ?? false));

export function useStudio(projectId: string, enabled = true) {
  const client = useClient();
  const q = useQuery({
    queryKey: studioKeys.view(projectId),
    queryFn: () => client.studio.view(projectId),
    enabled,
    // The live event refreshes it too; this covers a dropped connection while the agent works.
    refetchInterval: (q) =>
      studioWorking(q.state.data) || answering(q.state.data) ? STUDIO_WORKING_REFRESH_MS : false,
  });
  // The old app's inventory comes on its own, once per version of its files: it is most of the
  // view's size on a large old app and changes far less often than the rest.
  const legacy = q.data?.legacy;
  const version = legacy?.inventoryVersion ?? "";
  const separate = Boolean(legacy && version && legacy.inventory.length === 0);
  const inv = useQuery({
    queryKey: ["studio-inventory", projectId, version],
    queryFn: () => client.studio.legacyInventory(projectId),
    enabled: enabled && separate,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 60_000,
    // While a new version loads, the last one stays on screen.
    placeholderData: keepPreviousData,
  });
  const inventory = inv.data?.inventory;
  const data = useMemo(
    () =>
      q.data && separate && inventory
        ? { ...q.data, legacy: { ...q.data.legacy, inventory } }
        : q.data,
    [q.data, separate, inventory],
  );
  return { ...q, data } as typeof q;
}

/**
 * A change to the studio: the server answers the whole view, which replaces the cached one. A
 * failure is shown as a toast with the server's reason.
 */
export function useStudioAction<A>(
  projectId: string,
  run: (client: CodeFactoryClient, projectId: string, arg: A) => Promise<StudioView>,
  opts: { success?: string } = {},
) {
  const client = useClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (arg: A) => run(client, projectId, arg),
    onSuccess: (view) => {
      queryClient.setQueryData(studioKeys.view(projectId), view);
      if (opts.success) toast.success(opts.success);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  });
}

/** A change that takes no argument (`mutate()`), otherwise like `useStudioAction`. */
export function useStudioCommand(
  projectId: string,
  run: (client: CodeFactoryClient, projectId: string) => Promise<StudioView>,
  opts: { success?: string } = {},
) {
  const action = useStudioAction<null>(projectId, (c, id) => run(c, id), opts);
  return { isPending: action.isPending, mutate: () => action.mutate(null) };
}

/**
 * Whether Product Studio's current-state step is settled: the code is mapped, or the step isn't
 * needed because the repository has no real code yet.
 */
export function currentStateDone(view: StudioView): boolean {
  return !view.code.real || view.doc.codebase?.status === "done";
}
