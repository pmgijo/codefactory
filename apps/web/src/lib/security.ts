import type {
  Project,
  SecurityFixRequest,
  SecurityLink,
  SecurityReportView,
  Snapshot,
} from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useClient } from "./api";
import { snapshotKey } from "./queries";

/**
 * Snyk and Wiz in the UI (`docs/security-issues.md`): whether CodeFactory can read them, a
 * project's link and open issues, and starting a session that fixes chosen issues.
 */

const statusKey = ["security", "status"] as const;
const reportKey = (projectId: string) => ["security", "report", projectId] as const;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether each source can be read; checked again when `key` (its settings) changes. */
export function useSecurityStatus(key: unknown = null) {
  const client = useClient();
  return useQuery({
    queryKey: [...statusKey, key],
    queryFn: () => client.security.status(),
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  });
}

/** Check the connections again now (after a setting or secret changed). */
export function useRecheckSecurity() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ["security"] });
}

/** The project's open security issues as last read, and which ones agents work on, when `enabled`. */
export function useSecurityReport(projectId: string, enabled = true) {
  const client = useClient();
  return useQuery({
    queryKey: reportKey(projectId),
    // The server answers from its stored report (the tools are read only by Refresh), so this is
    // cheap: it keeps which issues agents are working on current.
    queryFn: () => client.security.report(projectId),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

/** Read the project's issues from the tools again now. */
export function useSecurityRefresh(projectId: string) {
  const client = useClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => client.security.report(projectId, true),
    onSuccess: (data: SecurityReportView) => queryClient.setQueryData(reportKey(projectId), data),
    onError: (error) =>
      toast.error("Couldn't read the security issues", { description: message(error) }),
  });
}

/** The Snyk targets that match the project's repository. */
export function useSnykTargets(projectId: string) {
  const client = useClient();
  return useMutation({
    mutationFn: () => client.security.snykTargets(projectId),
    onError: (error) => toast.error("Couldn't look in Snyk", { description: message(error) }),
  });
}

/** Link the project to Snyk and Wiz, change the link, or unlink it (null). */
export function useSecurityLink(project: Project) {
  const client = useClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (security: SecurityLink | null) => client.updateProject(project.id, { security }),
    onSuccess: (updated: Project) => {
      queryClient.setQueryData<Snapshot>(snapshotKey, (s) =>
        s ? { ...s, projects: s.projects.map((p) => (p.id === updated.id ? updated : p)) } : s,
      );
      void queryClient.invalidateQueries({ queryKey: reportKey(project.id) });
      toast.success(updated.security ? "Snyk and Wiz link saved" : "Snyk and Wiz unlinked");
    },
    onError: (error) => toast.error("Couldn't change the link", { description: message(error) }),
  });
}

/** Start a session that fixes the chosen issues. */
export function useSecurityFix(projectId: string) {
  const client = useClient();
  return useMutation({
    mutationFn: (req: SecurityFixRequest) => client.security.fix(projectId, req),
    onError: (error) => toast.error("Couldn't start the fix", { description: message(error) }),
  });
}
