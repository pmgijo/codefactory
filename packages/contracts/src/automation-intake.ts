import { z } from "zod";

/** Issue sources and labels used by automatic issue intake in Assisted mode. */
export const AutomationIntake = z.object({
  source: z.enum(["both", "github", "jira"]).default("both"),
  /** Null keeps the existing GitHub event behavior without a project-wide label filter. */
  githubLabel: z.string().trim().min(1).max(255).nullable().default(null),
  jiraLabel: z.string().trim().min(1).max(255).default("codefactory"),
});
export type AutomationIntake = z.infer<typeof AutomationIntake>;
