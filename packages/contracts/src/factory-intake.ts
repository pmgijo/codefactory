import { z } from "zod";
import { Timestamp } from "./common";
import { SECURITY_FIX_MAX, SecuritySeverity, SecuritySource } from "./security";

/**
 * Where the Automated Workflow (the software factory, §10.1 Intake) takes its new work from: one
 * source a person picks per project. `studio`: the stories accepted in Product Studio's backlog
 * (`docs/product-studio.md`); `github`: issues; `jira`: the person's tasks labelled for
 * CodeFactory (`docs/jira-issue-source.md`); `snyk`, `sonar`, `wiz`: open findings from that one
 * tool (`docs/security-issues.md`), never mixed with another's.
 */
export const FactoryIntakeSource = z.enum(["github", "studio", "jira", "snyk", "sonar", "wiz"]);
export type FactoryIntakeSource = z.infer<typeof FactoryIntakeSource>;

/** The display name of each source, in the order the picker lists them. */
export const FACTORY_INTAKE_SOURCE_NAMES: Record<FactoryIntakeSource, string> = {
  github: "GitHub issues",
  studio: "Product Studio backlog",
  jira: "Jira tasks",
  snyk: "Snyk",
  sonar: "SonarQube",
  wiz: "Wiz",
};

/**
 * The project's Automated Workflow intake (`Project.factoryIntake`). For a findings source, each
 * work item is one batch of its open findings at `minSeverity` or above, at most `batchSize`,
 * sized for one pull request. Absent on a project: the earlier intake (GitHub issues, and Jira
 * tasks when Jira is linked).
 */
export const FactoryIntake = z.object({
  source: FactoryIntakeSource,
  /** Findings sources only: the least severe finding a batch takes. */
  minSeverity: SecuritySeverity.default("high"),
  /** Findings sources only: the most findings one work item (one pull request) takes. */
  batchSize: z.int().min(1).max(SECURITY_FIX_MAX).default(8),
});
export type FactoryIntake = z.infer<typeof FactoryIntake>;

/** The findings tool a source reads, or null for the others (GitHub, Product Studio, Jira). */
export function findingsSourceOf(source: FactoryIntakeSource): SecuritySource | null {
  return source === "snyk" || source === "sonar" || source === "wiz" ? source : null;
}

/**
 * What the last check's findings intake did (§10.1 Intake), so the factory says why no new batch
 * came in. `took`: a batch was taken; otherwise `text` says why not (a batch still waits for an
 * agent, the tool isn't set up or linked, couldn't be read, or has no open findings at the
 * severity that aren't already in a batch). Kept in memory: none until the first check after a
 * restart.
 */
export const FactoryIntakeNote = z.object({
  source: SecuritySource,
  took: z.boolean(),
  text: z.string(),
  at: Timestamp,
});
export type FactoryIntakeNote = z.infer<typeof FactoryIntakeNote>;
