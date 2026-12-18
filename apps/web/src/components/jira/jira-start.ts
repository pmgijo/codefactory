import type { JiraTask } from "@codefactory/contracts";
import { useNavigate } from "@tanstack/react-router";
import { newSessionDraftKey, useComposerStore } from "@/stores/composer";
import { useNewSessionStore } from "@/stores/new-session";

/** What New session starts with for a task. */
export function taskPrompt(task: JiraTask): string {
  const facts = [task.type, task.priority && `${task.priority} priority`, task.status]
    .filter(Boolean)
    .join(" · ");
  return [
    `Jira task ${task.key}: ${task.summary}`,
    task.url,
    facts,
    ...(task.description ? ["", "What the task says:", task.description] : []),
    "",
    "Read the task in Jira before you start, and work on it in this session.",
  ].join("\n");
}

/**
 * Start a session from a Jira task: New session opens with the task as its first message and
 * its work key (`jira:<key>`), dropping a GitHub issue an earlier start linked the draft to.
 * `specFirst` turns Spec first on for the draft (the GitHub issues and Jira tabs' default).
 */
export function useStartFromJira(projectId: string) {
  const navigate = useNavigate();
  return (task: JiraTask, opts: { specFirst?: boolean } = {}) => {
    useComposerStore.getState().setText(newSessionDraftKey(projectId), taskPrompt(task));
    const drafts = useNewSessionStore.getState();
    drafts.setWorkKey(projectId, `jira:${task.key}`);
    drafts.setIssue(projectId, null);
    if (opts.specFirst !== undefined) drafts.setChoice(projectId, { specFirst: opts.specFirst });
    void navigate({ to: "/projects/$projectId/new", params: { projectId } });
  };
}
