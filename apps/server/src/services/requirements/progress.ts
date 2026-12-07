import type {
  GithubIssue,
  GithubPr,
  JiraTask,
  RequirementProgress,
  RequirementProgressState,
  RequirementsBrief,
} from "@codefactory/contracts";

/**
 * What has been done, per requirement (§12.9): read from the issues its work items became and,
 * on GitHub, the pull requests that close them. Nothing is remembered about progress; it is
 * worked out from GitHub's and Jira's synced state every time the brief is read.
 */

export interface ProgressInputs {
  githubIssues: GithubIssue[];
  githubPrs: GithubPr[];
  /** The linked Jira project's synced open tasks. */
  jiraTasks: JiraTask[];
  /** True when the Jira sync reads every open task (no extra JQL): a key missing from it is done. */
  jiraComplete: boolean;
}

type IssueRow = RequirementProgress["issues"][number];

export function briefProgress(
  brief: RequirementsBrief,
  inputs: ProgressInputs,
): RequirementProgress[] {
  const draft = brief.draft;
  if (!draft) return [];
  const issues = new Map(inputs.githubIssues.map((i) => [i.number, i]));
  const tasks = new Map(inputs.jiraTasks.map((t) => [t.key, t]));

  const rows = new Map<string, IssueRow>();
  const stateOf = (key: string): { row: IssueRow; started: boolean } | null => {
    const item = brief.workItems.find((w) => w.issues.some((i) => i.key === key));
    const link = item?.issues.find((i) => i.key === key);
    if (!item || !link) return null;
    if (link.target === "github") {
      const number = Number(key.replace("#", ""));
      const issue = issues.get(number);
      const prs = inputs.githubPrs
        .filter((p) => p.linkedIssues.includes(number))
        .map((p) => ({ number: p.number, url: p.url, state: p.state }));
      const row: IssueRow = {
        key,
        url: link.url,
        title: issue?.title ?? item.title,
        state: issue ? issue.state : "unknown",
        prs,
      };
      return { row, started: prs.length > 0 };
    }
    const task = tasks.get(key);
    const state = task
      ? task.statusCategory === "done"
        ? "closed"
        : "open"
      : inputs.jiraComplete
        ? "closed"
        : "unknown";
    const row: IssueRow = {
      key,
      url: link.url,
      title: task?.summary ?? item.title,
      state,
      prs: [],
    };
    return { row, started: task?.statusCategory === "in_progress" };
  };

  return draft.requirements
    .filter((r) => r.status === "accepted" || r.status === "out_of_scope")
    .map((r) => {
      if (r.status === "out_of_scope" || r.priority === "wont") {
        return {
          requirementId: r.id,
          title: r.title,
          priority: r.priority,
          state: "descoped",
          issues: [],
        };
      }
      const keys = brief.workItems
        .filter((w) => w.requirementIds.includes(r.id))
        .flatMap((w) => w.issues.map((i) => i.key));
      const found = [...new Set(keys)].flatMap((k) => {
        const cached = rows.get(k);
        if (cached) return [{ row: cached, started: cached.prs.length > 0 }];
        const s = stateOf(k);
        if (s) rows.set(k, s.row);
        return s ? [s] : [];
      });
      let state: RequirementProgressState;
      if (found.length === 0) state = "not_planned";
      else if (found.every((f) => f.row.state === "closed")) state = "done";
      else if (found.some((f) => f.started || f.row.state === "closed")) state = "in_progress";
      else state = "not_started";
      return {
        requirementId: r.id,
        title: r.title,
        priority: r.priority,
        state,
        issues: found.map((f) => f.row),
      };
    });
}
