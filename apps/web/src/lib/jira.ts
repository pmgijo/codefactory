import {
  type JiraConnection,
  type JiraLink,
  type JiraTasksResponse,
  jiraKeyOf,
  jiraTaskUrl,
  type Project,
  type Snapshot,
} from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import { useClient } from "./api";
import { platform } from "./platform";
import { snapshotKey, useProject } from "./queries";
import { onLiveEvent } from "./realtime";

/**
 * Jira in the UI (`docs/jira-issue-source.md`): whether CodeFactory is signed in to Atlassian, the
 * sign-in (opened in the browser), a project's link to a Jira space and its synced tasks.
 */

const statusKey = ["jira", "status"] as const;
const tasksKey = (projectId: string) => ["jira", "tasks", projectId] as const;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The sign-in's status; checked every two seconds while a sign-in waits for the browser. */
export function useJiraStatus() {
  const client = useClient();
  return useQuery({
    queryKey: statusKey,
    queryFn: () => client.jira.status(),
    refetchInterval: (q) => (q.state.data?.state === "pending" ? 2_000 : false),
    refetchOnWindowFocus: true,
  });
}

/** Sign in, sign out. Signing in opens Atlassian's page in the browser. */
export function useJiraSignIn() {
  const client = useClient();
  const queryClient = useQueryClient();
  const settle = (status?: JiraConnection) => {
    if (status) queryClient.setQueryData(statusKey, status);
    void queryClient.invalidateQueries({ queryKey: ["jira"] });
  };
  const signIn = useMutation({
    mutationFn: () => client.jira.connect(),
    onSuccess: ({ authorizeUrl }) => {
      if (authorizeUrl) {
        platform.openExternal(authorizeUrl);
        toast("Finish signing in to Atlassian in your browser");
      }
      settle();
    },
    onError: (error) =>
      toast.error("Couldn't start the sign-in to Atlassian", { description: message(error) }),
  });
  const signOut = useMutation({
    mutationFn: () => client.jira.disconnect(),
    onSuccess: settle,
    onError: (error) => toast.error("Couldn't sign out", { description: message(error) }),
  });
  return { signIn, signOut };
}

/** A project's synced tasks, read again when a sync changes them. */
export function useJiraTasks(projectId: string) {
  const client = useClient();
  const queryClient = useQueryClient();
  useEffect(
    () =>
      onLiveEvent((env) => {
        if (env.type === "jira.tasks.synced" && env.payload.projectId === projectId) {
          void queryClient.invalidateQueries({ queryKey: tasksKey(projectId) });
        }
      }),
    [projectId, queryClient],
  );
  return useQuery({
    queryKey: tasksKey(projectId),
    queryFn: () => client.jira.tasks(projectId),
    refetchInterval: 60_000,
  });
}

/** Read the project's tasks from Jira now. */
export function useJiraRefresh(projectId: string) {
  const client = useClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => client.jira.refresh(projectId),
    onSuccess: (data: JiraTasksResponse) => queryClient.setQueryData(tasksKey(projectId), data),
    onError: (error) => toast.error("Couldn't read Jira", { description: message(error) }),
  });
}

/** Link the project to a Jira space, change the link, or unlink it (null). */
export function useJiraLink(project: Project) {
  const client = useClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jira: JiraLink | null) => client.updateProject(project.id, { jira }),
    onSuccess: (updated: Project) => {
      queryClient.setQueryData<Snapshot>(snapshotKey, (s) =>
        s ? { ...s, projects: s.projects.map((p) => (p.id === updated.id ? updated : p)) } : s,
      );
      void queryClient.invalidateQueries({ queryKey: tasksKey(project.id) });
      toast.success(
        updated.jira ? `Linked to Jira ${updated.jira.projectKey}` : "Unlinked from Jira",
      );
    },
    onError: (error) =>
      toast.error("Couldn't change the Jira link", { description: message(error) }),
  });
}

/**
 * The Jira task a piece of work is on, from its work key (`jira:PAY-142`), with its page when the
 * project is still linked to the task's site. Null for other work.
 */
export function useJiraTaskOf(
  projectId: string | null | undefined,
  workKey: string | null | undefined,
): { key: string; url: string | null } | null {
  return jiraTaskOf(useProject(projectId), workKey);
}

/** `useJiraTaskOf` for a project already in hand. */
export function jiraTaskOf(
  project: Pick<Project, "jira"> | undefined,
  workKey: string | null | undefined,
): { key: string; url: string | null } | null {
  const key = jiraKeyOf(workKey);
  if (!key) return null;
  return { key, url: project?.jira ? jiraTaskUrl(project.jira.site, key) : null };
}
