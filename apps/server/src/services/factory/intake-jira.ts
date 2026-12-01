import {
  type FactoryLoop,
  JIRA_INTAKE_LABEL,
  type JiraTask,
  jiraKeyOf,
  jiraWorkKey,
  type Project,
} from "@codefactory/contracts";
import type { FactoryContext } from "./context";

/**
 * Intake from Jira (`docs/jira-issue-source.md` §5): a linked project's synced tasks that a person
 * labelled `codefactory` become work items, as GitHub issues do. The label is the person's
 * go-ahead, so nothing else is checked here; until the owner decides who counts as a trusted
 * reporter, the items are `admitted`: they run through the pipeline but a person always merges
 * the result. The task's description is the item's summary, quoted to the agents like an issue
 * body (untrusted input). No GitHub issue is made for them: the work is tracked on the Jira task,
 * by its work key `jira:<KEY>`.
 */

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

export async function intakeJiraTasks(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
): Promise<FactoryLoop> {
  if (!project.jira || !ctx.jira) return loop;
  const known = new Set(
    ctx.store.items(project.id).flatMap((i) => {
      const key = jiraKeyOf(i.workKey);
      return key ? [key] : [];
    }),
  );
  const fresh = ctx.jira
    .tasks(project.id)
    .filter((t) => t.statusCategory !== "done" && labelledForFactory(t) && !known.has(t.key))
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
      note: `Taken in from Jira ${task.key} (labelled ${JIRA_INTAKE_LABEL}); a person merges the result`,
    });
  }
  return loop;
}
