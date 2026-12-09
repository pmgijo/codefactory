import {
  type Automation,
  type GithubIssue,
  isFactoryMode,
  type Project,
} from "@codefactory/contracts";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../../db/client";
import { automationRuns, githubIssues } from "../../db/schema";
import { rowToIssue } from "../github/rows";
import { type TriggerEvent, triggerMatches } from "./event-triggers";
import { issueVars } from "./prompt";

/** Project-level filtering applies only to issue-triggered work, never notifications. */
export function permitsGithubIntake(project: Project, automation: Automation, event: TriggerEvent) {
  if (!event.event.startsWith("issue.")) return true;
  if (automation.action.type !== "triage" && automation.action.type !== "start_session")
    return true;
  if (isFactoryMode(project.autonomyMode)) return true;
  const intake = project.automationIntake;
  if (intake?.source === "jira") return false;
  if (!intake?.githubLabel) return true;
  return Boolean(
    event.issue?.state === "open" &&
      event.issue.labels.some((label) => label.toLowerCase() === intake.githubLabel?.toLowerCase()),
  );
}

/** Matching open issues form a restart-safe backlog; recorded runs keep each issue from repeating. */
export function pendingGithubIntake(
  db: Db,
  project: Project,
  automation: Automation,
  issueNumber?: number,
): GithubIssue[] {
  const trigger = automation.trigger;
  if (
    project.autonomyMode !== "assisted" ||
    project.kind !== "github" ||
    !project.automationIntake?.githubLabel ||
    project.automationIntake.source === "jira" ||
    trigger.type !== "event" ||
    (trigger.event !== "issue.opened" && trigger.event !== "issue.labeled") ||
    (automation.action.type !== "triage" && automation.action.type !== "start_session")
  )
    return [];

  const handled = new Set(
    db
      .select({ number: automationRuns.issueNumber })
      .from(automationRuns)
      .where(
        and(
          eq(automationRuns.projectId, project.id),
          eq(automationRuns.automationId, automation.id),
          issueNumber === undefined ? undefined : eq(automationRuns.issueNumber, issueNumber),
          inArray(automationRuns.status, ["queued", "running", "completed", "failed", "cancelled"]),
        ),
      )
      .all()
      .map((row) => row.number),
  );
  return db
    .select()
    .from(githubIssues)
    .where(
      and(
        eq(githubIssues.projectId, project.id),
        eq(githubIssues.state, "open"),
        issueNumber === undefined ? undefined : eq(githubIssues.number, issueNumber),
      ),
    )
    .all()
    .map((row) => rowToIssue(row))
    .filter((issue) => {
      if (handled.has(issue.number)) return false;
      const event: TriggerEvent = {
        event: trigger.event,
        projectId: project.id,
        issue,
        vars: issueVars(issue),
        labels: issue.labels,
        branch: null,
        author: issue.author,
        sessionId: null,
      };
      return permitsGithubIntake(project, automation, event) && triggerMatches(automation, event);
    });
}
