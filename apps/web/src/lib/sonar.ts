import type { Project, Snapshot, SonarLink } from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useClient } from "./api";
import { snapshotKey } from "./queries";

/**
 * Sonar in the UI (`docs/sonar.md`): whether CodeFactory can reach the Sonar server, a project's
 * Sonar keys, and a pull request's quality gate details.
 */

const statusKey = ["sonar", "status"] as const;
const reportKey = (projectId: string, number: number) =>
  ["sonar", "report", projectId, number] as const;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether the address and token work; checked again when settings change. */
export function useSonarStatus(key: unknown = null) {
  const client = useClient();
  return useQuery({
    queryKey: [...statusKey, key],
    queryFn: () => client.sonar.status(),
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  });
}

/** Check the connection again now (after the address or token changed). */
export function useRecheckSonar() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: statusKey });
}

/** A pull request's Sonar details, read when `enabled` (the Sonar check failed and it's opened). */
export function useSonarReport(projectId: string, number: number, enabled: boolean) {
  const client = useClient();
  return useQuery({
    queryKey: reportKey(projectId, number),
    queryFn: () => client.sonar.report(projectId, number),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

/** Read a pull request's Sonar details again now. */
export function useSonarRefresh(projectId: string, number: number) {
  const client = useClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => client.sonar.report(projectId, number, true),
    onSuccess: (data) => queryClient.setQueryData(reportKey(projectId, number), data),
    onError: (error) => toast.error("Couldn't read Sonar", { description: message(error) }),
  });
}

/** The Sonar project keys found in the project's files. */
export function useSonarDetect(projectId: string) {
  const client = useClient();
  return useMutation({
    mutationFn: () => client.sonar.detect(projectId),
    onError: (error) =>
      toast.error("Couldn't look for Sonar keys", { description: message(error) }),
  });
}

/** Link the project's Sonar projects, change them, or unlink them (null). */
export function useSonarLink(project: Project) {
  const client = useClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sonar: SonarLink | null) => client.updateProject(project.id, { sonar }),
    onSuccess: (updated: Project) => {
      queryClient.setQueryData<Snapshot>(snapshotKey, (s) =>
        s ? { ...s, projects: s.projects.map((p) => (p.id === updated.id ? updated : p)) } : s,
      );
      void queryClient.invalidateQueries({ queryKey: ["sonar", "report", project.id] });
      const n = updated.sonar?.keys.length ?? 0;
      toast.success(
        updated.sonar ? `Sonar linked: ${n} project key${n === 1 ? "" : "s"}` : "Sonar unlinked",
      );
    },
    onError: (error) =>
      toast.error("Couldn't change the Sonar link", { description: message(error) }),
  });
}
