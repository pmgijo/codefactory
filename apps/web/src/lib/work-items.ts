import type { FactoryWorkItem, GithubIssue, JiraTask, Session } from "@codefactory/contracts";

/**
 * The project's Work tab (§13): its open GitHub issues and Jira tasks in one shape, each with
 * where its work stands, read from the sessions (or factory items) that took it up.
 */

export type WorkSource = "github" | "jira";

export interface WorkItem {
  source: WorkSource;
  /** `issue:42` or `jira:BILL-12`: the session work key Start uses for it. */
  workKey: string;
  /** `#42` or `BILL-12`. */
  label: string;
  title: string;
  url: string;
  /** Labels (GitHub) or the task's type and priority (Jira). */
  tags: string[];
  /** The assignee or author shown on the row. */
  person: string | null;
  /** Assigned to the person using CodeFactory (Jira only; GitHub issues aren't assigned here). */
  mine: boolean;
  updatedAt: string | null;
  github?: GithubIssue;
  jira?: JiraTask;
}

export function fromIssue(issue: GithubIssue): WorkItem {
  return {
    source: "github",
    workKey: `issue:${issue.number}`,
    label: `#${issue.number}`,
    title: issue.title,
    url: issue.url,
    tags: issue.labels.slice(0, 3),
    person: issue.author,
    mine: false,
    updatedAt: issue.updatedAt,
    github: issue,
  };
}

export function fromJira(task: JiraTask, mine: boolean): WorkItem {
  return {
    source: "jira",
    workKey: `jira:${task.key}`,
    label: task.key,
    title: task.summary,
    url: task.url,
    tags: [task.type, task.priority].filter((t): t is string => Boolean(t)),
    person: task.assignee,
    mine,
    updatedAt: task.updatedAt ?? null,
    jira: task,
  };
}

/** Where an item's work stands. */
export type WorkStatus =
  | { kind: "not_started" }
  | { kind: "writing_spec"; session: Session }
  /** `waiting`: how many of the item's sessions have a spec for you, this one the oldest. */
  | { kind: "spec_review"; session: Session; waiting: number }
  | { kind: "in_progress"; session: Session }
  | { kind: "pr_open"; session: Session }
  | { kind: "merged"; session: Session }
  | { kind: "factory"; stage: FactoryWorkItem["stage"]; item: FactoryWorkItem };

/** The agent sessions that took the item up: by its linked issue, or by its work key. */
function sessionsFor(item: WorkItem, sessions: readonly Session[]): Session[] {
  return sessions.filter(
    (s) =>
      s.role === "agent" &&
      !s.archivedAt &&
      (s.workKey === item.workKey ||
        (item.github !== undefined && s.issue?.number === item.github.number) ||
        (item.github !== undefined && item.github.sessionIds.includes(s.id))),
  );
}

/** The session that says most about the work: the newest one. */
const newest = (list: Session[]) =>
  [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

/**
 * Where the item stands: a factory item that took it (in a factory mode), else its newest
 * session's spec, pull request or progress, else not started.
 */
export function workStatus(
  item: WorkItem,
  sessions: readonly Session[],
  factoryItems: readonly FactoryWorkItem[] = [],
): WorkStatus {
  if (item.github) {
    const n = item.github.number;
    const f = factoryItems.find((w) => w.issue?.number === n);
    if (f) return { kind: "factory", stage: f.stage, item: f };
  }
  const taken = sessionsFor(item, sessions);
  // Agents working on it side by side each hand in their own spec: any one waiting on you shows,
  // the oldest first, so approving one brings up the next instead of hiding the rest.
  const proposed = taken
    .filter((x) => x.spec?.state === "proposed")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const first = proposed[0];
  if (first) return { kind: "spec_review", session: first, waiting: proposed.length };
  const session = newest(taken);
  if (!session) return { kind: "not_started" };
  if (session.pr?.state === "merged") return { kind: "merged", session };
  if (session.pr?.state === "open" || session.pr?.state === "draft") {
    return { kind: "pr_open", session };
  }
  const spec = session.spec;
  // Only while the agent works: one that stopped without handing its spec in isn't writing it.
  const writing = ["created", "queued", "starting", "running"].includes(session.status);
  if (writing && (spec?.state === "waiting" || spec?.state === "changes_requested")) {
    return { kind: "writing_spec", session };
  }
  return { kind: "in_progress", session };
}

export type WorkFilter = "all" | "needs_me" | "not_started" | "in_progress" | "mine";

/** Whether a row passes the filter and the search. */
export function workMatches(
  item: WorkItem,
  status: WorkStatus,
  filter: WorkFilter,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (q && !`${item.label} ${item.title} ${item.tags.join(" ")}`.toLowerCase().includes(q)) {
    return false;
  }
  switch (filter) {
    case "all":
      return true;
    case "needs_me":
      return status.kind === "spec_review";
    case "not_started":
      return status.kind === "not_started";
    case "in_progress":
      return status.kind !== "not_started" && status.kind !== "merged";
    case "mine":
      return item.mine;
  }
}
