import type { GitHubIssueRef, GithubIssue } from "@codefactory/contracts";
import { useNavigate } from "@tanstack/react-router";
import { newSessionDraftKey, useComposerStore } from "@/stores/composer";
import { useNewSessionStore } from "@/stores/new-session";

/** The longest issue body the first message carries; the agent reads the rest on GitHub. */
export const ISSUE_BODY_MAX = 4_000;

/**
 * The first message of a session started from a GitHub issue: what it is, where it is, and what
 * it says, trimmed. Like a Jira task's (`taskPrompt`), the agent is told to read the issue itself.
 */
export function issuePrompt(
  issue: Pick<GithubIssue, "number" | "title" | "url" | "labels" | "body">,
): string {
  const body = issue.body?.trim() ?? "";
  const trimmed =
    body.length > ISSUE_BODY_MAX ? `${body.slice(0, ISSUE_BODY_MAX).trimEnd()}\n[…]` : body;
  return [
    `GitHub issue #${issue.number}: ${issue.title}`,
    issue.url,
    ...(issue.labels.length > 0 ? [`Labels: ${issue.labels.join(", ")}`] : []),
    ...(trimmed ? ["", "What the issue says:", trimmed] : []),
    "",
    `Read the issue on GitHub before you start (\`gh issue view ${issue.number}\` shows it with its comments), and work on it in this session.`,
  ].join("\n");
}

/** The issue a session started from it is linked to (`CreateSessionRequest.issue`). */
export function issueRef(issue: Pick<GithubIssue, "number" | "title" | "url">): GitHubIssueRef {
  return { number: issue.number, url: issue.url, title: issue.title };
}

/**
 * Start a session from an issue, as the Jira tab does for a task: New session opens with the
 * issue as its first message, the server's work key for it (`issue:<n>`), and the issue linked,
 * so the session gets Clarify and its pull request can close the issue.
 */
export function useStartFromIssue(projectId: string) {
  const navigate = useNavigate();
  return (issue: GithubIssue, opts: { specFirst?: boolean } = {}) => {
    useComposerStore.getState().setText(newSessionDraftKey(projectId), issuePrompt(issue));
    const drafts = useNewSessionStore.getState();
    drafts.setWorkKey(projectId, `issue:${issue.number}`);
    drafts.setIssue(projectId, issueRef(issue));
    // The Work tab starts with Spec first on; the GitHub tab leaves the draft's choice as it is.
    if (opts.specFirst !== undefined) drafts.setChoice(projectId, { specFirst: opts.specFirst });
    void navigate({ to: "/projects/$projectId/new", params: { projectId } });
  };
}
