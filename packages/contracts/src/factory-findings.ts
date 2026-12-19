import { z } from "zod";
import { SECURITY_CLAIM_DAYS, type SecurityFinding, SecuritySource } from "./security";

/**
 * What became of each finding of a Snyk, SonarQube or Wiz batch in the Automated Workflow
 * (`FactoryItem.findingResults`), so later batches don't try the same fix again: the tool marks a
 * finding resolved only after the merged fix is scanned, which takes a while, and a finding the
 * builder left on purpose (a false positive, no fixed version yet) stays reported.
 */

/**
 * `pending`: taken, not reported yet (a batch merged without a report counts as `fixed`);
 * `fixed`: changed in this batch's pull request; `left`: left as it is, with the reason.
 */
export const FactoryFindingOutcome = z.enum(["pending", "fixed", "left"]);
export type FactoryFindingOutcome = z.infer<typeof FactoryFindingOutcome>;

/** One finding of a batch and what became of it. */
export const FactoryFindingResult = z.object({
  source: SecuritySource,
  id: z.string().min(1),
  /**
   * The finding as the tool reported it when the batch took it (`findingFingerprint`): one left
   * on purpose, or rejected by a person, is taken again only once this changes.
   */
  seen: z.string().max(400),
  outcome: FactoryFindingOutcome.default("pending"),
  /** Why it was left; null otherwise. */
  reason: z.string().max(500).nullable().default(null),
});
export type FactoryFindingResult = z.infer<typeof FactoryFindingResult>;

/** `factory_report_scan_findings`: the builder of a findings batch says what it did with each. */
export const FactoryScanFindingsReport = z.object({
  findings: z
    .array(
      z.object({
        id: z.string().trim().min(1).describe("The finding's id, as the brief lists it"),
        outcome: z.enum(["fixed", "left"]),
        reason: z
          .string()
          .trim()
          .max(500)
          .optional()
          .describe(
            "For `left`: why (a false positive, no fixed version yet, a breaking upgrade, needs a person's decision)",
          ),
      }),
    )
    .min(1)
    .max(100),
});
export type FactoryScanFindingsReport = z.infer<typeof FactoryScanFindingsReport>;

/**
 * How long a fixed finding is left alone after its batch merged or failed, for the tool to scan
 * the default branch again and drop it.
 */
export const FINDING_SETTLE_DAYS = SECURITY_CLAIM_DAYS;

/**
 * How many batches may try one finding (merged as fixed, failed or reverted). After that the
 * Automated Workflow leaves it to a person.
 */
export const FINDING_ATTEMPTS_MAX = 2;

/**
 * What a finding looks like to its tool, for telling whether it changed since a batch took it:
 * its severity, the package version, and the fix the tool suggests (a fixed version appearing is
 * what makes a finding left for "no fixed version" worth another try).
 */
export function findingFingerprint(
  f: Pick<SecurityFinding, "severity" | "package" | "fix">,
): string {
  const pkg = f.package ? `${f.package.name}@${f.package.version ?? ""}` : "";
  return [f.severity, pkg, (f.fix ?? "").replace(/\s+/g, " ").trim()].join("|").slice(0, 400);
}
