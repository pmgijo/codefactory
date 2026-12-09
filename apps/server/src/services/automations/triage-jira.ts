import {
  type InboxItem,
  isFactoryMode,
  type JiraTask,
  jiraTaskIsMine,
  jiraTaskUrl,
  jiraWorkKey,
  type Project,
  type StartedBy,
  StartSessionRequest,
  type StartSessionResponse,
  type TriagePolicy,
} from "@codefactory/contracts";
import { and, eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { sessions } from "../../db/schema";
import { UNTRUSTED_INPUT } from "../factory/prompts";

/**
 * Issue triage from Jira (`docs/jira-issue-source.md` §12). An engineer who assigned a task to
 * themselves and labelled it `codefactory` already decided it is work for CodeFactory, so no
 * model weighs it again: in a project outside the factory modes (which take it in themselves),
 * with its triage automation on, the task starts a session when the policy allows (`autoStart`,
 * not Manual), else it waits in the inbox as "Should I take this on?". Each task is handled once:
 * a session on its work key, or a decision about it (even a declined one), means it was.
 */

/** Inbox id of the "Should I take this on?" decision for a Jira task. */
export function jiraTriageItemId(projectId: string, key: string): string {
  return `triage:${projectId}:jira:${key}`;
}

/** The Jira task a triage decision is about, or null for a GitHub issue's. */
export function jiraKeyOfTriageItem(itemId: string, projectId: string): string | null {
  const prefix = `triage:${projectId}:jira:`;
  return itemId.startsWith(prefix) ? itemId.slice(prefix.length) : null;
}

/** What a Jira task's session starts with: the task, then what to do, its text untrusted. */
export function jiraSessionPrompt(task: Pick<JiraTask, "key" | "summary" | "url" | "description">) {
  return [
    `Work on Jira task ${task.key}: ${task.summary}`,
    task.url,
    task.description ? `\nWhat the task says:\n<task>\n${task.description}\n</task>` : "",
    "",
    "Implement the change in your worktree following the project's conventions, add or update tests that prove it, and run the test suite.",
    `Then open a pull request with create_pull_request whose title starts with "${task.key}: ", attach evidence (test output, and screenshots for UI changes) with attach_evidence, and call finish. If a detail is unclear, make the reasonable call within the task's scope and state the assumption in the pull request description. Ask with ask_user only if the change needs a protected area or a destructive or outward-facing step.`,
    UNTRUSTED_INPUT,
  ]
    .filter((l) => l !== "")
    .join("\n");
}

export interface JiraTriageDeps {
  /** Whether work on the task already has a session in the project, whatever its state. */
  hasSession(projectId: string, key: string): boolean;
  inbox: { find(id: string): InboxItem | undefined; put(item: InboxItem): void };
  start(req: StartSessionRequest): Promise<StartSessionResponse>;
}

/** Whether work on the task already has a session in the project (whatever its state). */
export function hasJiraSession(db: Db, projectId: string, key: string): boolean {
  return Boolean(
    db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.projectId, projectId), eq(sessions.workKey, jiraWorkKey(key))))
      .get(),
  );
}

/** Start a session for a Jira task, by the triage policy. */
export function startForJiraTask(
  deps: Pick<JiraTriageDeps, "start">,
  project: Project,
  task: Pick<JiraTask, "key" | "summary" | "url" | "description">,
  policy: TriagePolicy,
  startedBy: StartedBy,
  decision?: StartSessionRequest["conflict"],
): Promise<StartSessionResponse> {
  return deps.start(
    StartSessionRequest.parse({
      projectId: project.id,
      role: "agent",
      provider: policy.provider,
      model: policy.model,
      autonomy: policy.autonomy,
      purpose: `Resolve ${task.key}: ${task.summary}`.slice(0, 300),
      workKey: jiraWorkKey(task.key),
      startedBy,
      title: `${task.key} ${task.summary}`.slice(0, 200),
      input: { text: jiraSessionPrompt(task), attachments: [], from: "automation" },
      conflict: decision,
    }),
  );
}

/**
 * Triage the person's tasks after a read. `policy` is the triage automation's (capped as the
 * service caps it); null when the project has no triage automation on.
 */
export async function triageJiraTasks(
  deps: JiraTriageDeps,
  project: Project,
  tasks: readonly JiraTask[],
  me: string | null,
  triage: { policy: TriagePolicy; automationId: string } | null,
): Promise<void> {
  if (!triage || me === null || !project.jira || isFactoryMode(project.autonomyMode)) return;
  if (project.autonomyMode === "assisted" && project.automationIntake?.source === "github") return;
  const canStart = triage.policy.autoStart && project.autonomyMode !== "manual";
  for (const task of tasks) {
    const label =
      project.autonomyMode === "assisted" ? project.automationIntake?.jiraLabel : undefined;
    if (!jiraTaskIsMine(task, me, label)) continue;
    const id = jiraTriageItemId(project.id, task.key);
    if (deps.inbox.find(id) || deps.hasSession(project.id, task.key)) continue;
    if (canStart) {
      await startForJiraTask(deps, project, task, triage.policy, {
        kind: "automation",
        id: triage.automationId,
      });
      continue;
    }
    const now = new Date().toISOString();
    deps.inbox.put({
      id,
      kind: "triage",
      status: "open",
      priority: "normal",
      notify: "automation",
      title: `Should I take this on? ${task.key} ${task.summary}`.slice(0, 300),
      body: [task.description ?? "", `Jira task: ${jiraTaskUrl(project.jira.site, task.key)}`]
        .filter(Boolean)
        .join("\n\n"),
      projectId: project.id,
      sessionId: null,
      threadId: null,
      itemId: null,
      requestId: null,
      issue: null,
      pr: null,
      automationRunId: null,
      createdAt: now,
      updatedAt: now,
      resolvedAt: null,
      resolution: null,
    });
  }
}
