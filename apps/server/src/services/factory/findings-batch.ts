import {
  type FactoryItem,
  type FactoryItemStage,
  type FactoryScanFindingsReport,
  type Investigation,
  SECURITY_SOURCE_NAMES,
  SecuritySource,
  type Session,
} from "@codefactory/contracts";
import { badRequest } from "../errors";
import type { FactoryContext } from "./context";
import { itemFindingResults } from "./findings-history";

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

/** Stages where a batch's builder may still say what it did with its findings. */
const REPORTING: FactoryItemStage[] = ["building", "verifying", "watching"];

/**
 * `factory_report_scan_findings`: the builder of a findings batch says, per finding, whether its
 * pull request fixes it or leaves it (and why). Later batches leave a left finding alone until
 * the tool reports it differently, and a fixed one until the tool has scanned the fix
 * (`findings-history.ts`). A later report replaces an earlier one's outcome for the same finding.
 */
export function reportScanFindings(
  ctx: FactoryContext,
  session: Session,
  report: FactoryScanFindingsReport,
): { recorded: number; unknown: string[]; next: string } {
  const item = session.projectId
    ? ctx.store.items(session.projectId, REPORTING).find((i) => i.builderSessionId === session.id)
    : undefined;
  if (!item) throw badRequest("You are not building a factory work item", "not_a_builder");
  if (!isFindingsBatch(item)) {
    throw badRequest("This work item is not a batch of scan findings", "wrong_pipeline");
  }
  const results = itemFindingResults(item);
  const byId = new Map(report.findings.map((f) => [f.id, f]));
  const known = new Set(results.map((r) => r.id));
  const unknown = report.findings.map((f) => f.id).filter((id) => !known.has(id));
  let recorded = 0;
  const next = results.map((r) => {
    const said = byId.get(r.id);
    if (!said) return r;
    recorded += 1;
    return {
      ...r,
      outcome: said.outcome,
      reason: said.outcome === "left" ? (said.reason?.slice(0, 500) ?? "No reason given") : null,
    };
  });
  if (recorded > 0) ctx.store.updateItem(item.id, (i) => ({ ...i, findingResults: next }));
  const missing = next.filter((r) => r.outcome === "pending").map((r) => r.id);
  return {
    recorded,
    unknown,
    next: [
      `Recorded ${recorded} of ${next.length} findings.`,
      unknown.length > 0 ? `Not in this batch, ignored: ${unknown.join(", ")}.` : "",
      missing.length > 0
        ? `Still not reported: ${missing.join(", ")}. Report them too (fixed, or left with the reason).`
        : "Every finding is reported. Carry on with the pull request.",
    ]
      .filter(Boolean)
      .join(" "),
  };
}
