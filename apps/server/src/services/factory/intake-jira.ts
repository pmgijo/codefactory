import {
  type FactoryItem,
  type FactoryItemStage,
  type FactoryLoop,
  JIRA_INTAKE_LABEL,
  type JiraTask,
  jiraKeyOf,
  jiraTaskIsMine,
  jiraWorkKey,
  type Project,
} from "@codefactory/contracts";
import type { FactoryContext } from "./context";
import { recordStop } from "./stops";

/**
 * The software factory and Jira (`docs/jira-issue-source.md` §5, §12). Engineers assign tasks in
 * Jira; each person's CodeFactory takes only the tasks assigned to the account it is signed in
 * with and labelled `codefactory` (`jiraTaskIsMine`), so two people's never work on one task.
 * Those become work items, `admitted` until trust is decided (a person merges the result), with
 * the task's description as their summary (untrusted input) and no GitHub issue made for them.
 * When a task stops being the person's (reassigned, unlabelled, done or gone from the list), its
 * item stops: one that hasn't started is rejected, one being built or verified is stopped as a
 * person's call. Nothing happens while the account or a good read is unknown, so a failed read
 * never stops work.
 */

/** Stages before an agent works on the item: it can simply be dropped. */
const WAITING: FactoryItemStage[] = ["candidate", "backlog"];
/** Stages with an agent at work: its session is stopped and the item ends as stopped. */
const WORKING: FactoryItemStage[] = ["building", "verifying"];

/** Whether a task carries the intake label (Jira labels are case-sensitive; this isn't). */
export function labelledForFactory(task: Pick<JiraTask, "labels">): boolean {
  return task.labels.some((l) => l.toLowerCase() === JIRA_INTAKE_LABEL);
}

/** The labels a Jira task gives "Identify type": its own, and its type (Bug, Story…). */
export function jiraTypeLabels(task: Pick<JiraTask, "labels" | "type">): string[] {
  const type = task.type?.toLowerCase() ?? "";
  const mapped =
    type === "bug" || type === "defect"
      ? "bug"
      : ["story", "feature", "new feature", "improvement", "epic"].includes(type)
        ? "feature"
        : type === "documentation"
          ? "docs"
          : null;
  return [...task.labels, ...(mapped ? [mapped] : [])];
}

/** Why an item's task is no longer the person's, or null while it still is. */
export function whyNotMine(task: JiraTask | undefined, me: string): string | null {
  if (!task) return "is done in Jira or no longer matches the project's Jira link";
  if (task.statusCategory === "done") return "is done in Jira";
  if (task.assigneeId !== me) {
    return task.assignee ? `was reassigned to ${task.assignee} in Jira` : "was unassigned in Jira";
  }
  if (!labelledForFactory(task)) return `lost its ${JIRA_INTAKE_LABEL} label in Jira`;
  return null;
}

async function stopItem(ctx: FactoryContext, item: FactoryItem, why: string): Promise<void> {
  const key = jiraKeyOf(item.workKey) ?? item.workKey;
  const reason = `${key} ${why}`;
  if (WAITING.includes(item.stage)) {
    ctx.store.updateItem(item.id, (i) => ({
      ...i,
      stage: "rejected",
      reason,
      finishedAt: ctx.now().toISOString(),
    }));
    return;
  }
  const session = item.stage === "verifying" ? item.reviewerSessionId : item.builderSessionId;
  const working = session ?? item.builderSessionId;
  if (!working) return;
  // The stop is the person's call in Jira: the item ends as stopped, outside the failure streak.
  if (recordStop(ctx, item.projectId, working, { reason, by: "user" })) {
    await ctx.sessions.stop(working);
  }
}

export async function intakeJiraTasks(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
): Promise<FactoryLoop> {
  const jira = ctx.jira;
  if (!project.jira || !jira) return loop;
  const me = jira.me();
  if (me === null || !jira.healthy(project.id)) return loop;
  const tasks = new Map(jira.tasks(project.id).map((t) => [t.key, t]));
  const items = ctx.store.items(project.id).filter((i) => jiraKeyOf(i.workKey) !== null);

  // Items whose task stopped being this person's stop first.
  for (const item of items) {
    if (!WAITING.includes(item.stage) && !WORKING.includes(item.stage)) continue;
    const why = whyNotMine(tasks.get(jiraKeyOf(item.workKey) ?? ""), me);
    if (why) await stopItem(ctx, item, why);
  }

  const known = new Set(items.map((i) => jiraKeyOf(i.workKey)));
  const fresh = [...tasks.values()]
    .filter((t) => jiraTaskIsMine(t, me) && !known.has(t.key))
    .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
  for (const task of fresh) {
    ctx.store.createItem({
      projectId: project.id,
      workKey: jiraWorkKey(task.key),
      title: `${task.key}: ${task.summary}`.slice(0, 200),
      summary: [task.description ?? "", "", `Jira task: ${task.url}`]
        .join("\n")
        .trim()
        .slice(0, 8_000),
      source: "jira",
      stage: "candidate",
      trust: "admitted",
      author: task.reporter,
      issue: null,
      reason: null,
      note: `Taken in from Jira ${task.key}, assigned to you and labelled ${JIRA_INTAKE_LABEL}; a person merges the result`,
    });
  }
  return loop;
}
