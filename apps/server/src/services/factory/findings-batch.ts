import {
  type FactoryItem,
  type Investigation,
  SECURITY_SOURCE_NAMES,
  SecuritySource,
} from "@codefactory/contracts";

/**
 * A batch of code-scan findings (Snyk, SonarQube, Wiz) taken in by the Automated Workflow
 * (`intake-security.ts`). Its findings come from a scan, not a person's report: the tool already
 * showed where each one is, and most of them (a vulnerable dependency, a query built by
 * concatenation, a hard-coded secret) can't be shown as a failing test. So such a bug skips the
 * Reproduce step: it starts at the fix, with the scan's report as its investigation.
 */
export function isFindingsBatch(item: Pick<FactoryItem, "source" | "findings">): boolean {
  return scanSource(item) !== null;
}

/** The scan tool a findings batch came from; null for any other item. */
function scanSource(item: Pick<FactoryItem, "source" | "findings">): SecuritySource | null {
  const parsed = SecuritySource.safeParse(item.source);
  return parsed.success && item.findings.length > 0 ? parsed.data : null;
}

/** The investigation a findings batch starts with: the scan reported it, nothing to reproduce. */
export function findingsInvestigation(
  item: Pick<FactoryItem, "source" | "findings">,
  at: Date,
): Investigation | null {
  const source = scanSource(item);
  if (!source) return null;
  const count = item.findings.length;
  return {
    kind: "reproduction",
    outcome: "reproduced",
    summary: `Reported by a ${SECURITY_SOURCE_NAMES[source]} scan: ${count} open ${count === 1 ? "finding" : "findings"}. Nothing to reproduce; the fix starts from the scan's report.`,
    details: null,
    testPath: null,
    at: at.toISOString(),
  };
}
