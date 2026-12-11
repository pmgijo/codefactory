import { createHash } from "node:crypto";
import {
  type FactoryIntake,
  type FactoryItemStage,
  type FactoryLoop,
  FINDING_ATTEMPTS_MAX,
  findingKey,
  findingsSourceOf,
  type Project,
  pickFindings,
  SECURITY_SOURCE_NAMES,
  type SecurityFinding,
  type SecuritySource,
  securityFixBrief,
} from "@codefactory/contracts";
import type { FactoryContext } from "./context";
import { findingsInvestigation } from "./findings-batch";
import { type FindingsLeftOut, findingsLeftOut, newFindingResults } from "./findings-history";

/**
 * The Automated Workflow's intake from one findings tool (§10.1 Intake, `Project.factoryIntake`):
 * Snyk, SonarQube or Wiz, never mixed. Each work item is one batch of that tool's open findings at
 * the chosen severity or above, sized for one pull request (`pickFindings`), typed as a bug without
 * a model call, with no GitHub issue (the finding lives in its tool), and admitted: a person
 * merges it. It starts at the fix: the scan is its evidence, so there is no Reproduce step
 * (`findings-batch.ts`). Nothing is written to the tool, and a source that can't be read takes nothing in.
 */

/**
 * Which intakes a tick runs. The Automated Workflow takes new work from the one source the person
 * picked; unpicked, and in the dark factory, it takes GitHub issues and (when linked) Jira tasks.
 */
export function intakeFrom(project: Project): {
  github: boolean;
  jira: boolean;
  findings: FactoryIntake | null;
} {
  const picked = project.autonomyMode === "software_factory" ? project.factoryIntake : undefined;
  if (!picked) return { github: true, jira: true, findings: null };
  return {
    github: picked.source === "github",
    jira: picked.source === "jira",
    findings: findingsSourceOf(picked.source) ? picked : null,
  };
}

/** Stages of an item waiting for an agent: while one is there, no new batch is taken. */
const WAITING: FactoryItemStage[] = ["candidate", "backlog"];

/** The item's title: the tool, the most severe finding, and how many more. */
export function batchTitle(source: SecuritySource, findings: readonly SecurityFinding[]): string {
  const [first] = findings;
  const more = findings.length > 1 ? ` (and ${findings.length - 1} more)` : "";
  return `${SECURITY_SOURCE_NAMES[source]}: ${first?.title ?? "open findings"}${more}`.slice(
    0,
    200,
  );
}

function batchKey(source: SecuritySource, findings: readonly SecurityFinding[], now: Date) {
  const hash = createHash("sha256")
    .update(findings.map(findingKey).sort().join("\n"))
    .update(now.toISOString())
    .digest("hex")
    .slice(0, 12);
  return `${source}:${hash}`;
}

export async function intakeFindings(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  intake: FactoryIntake,
): Promise<FactoryLoop> {
  const source = findingsSourceOf(intake.source);
  if (!source || !ctx.security) return loop;
  const items = ctx.store.items(project.id).filter((i) => i.source === source);
  // One batch waits for an agent at a time; agents already at work keep theirs.
  if (items.some((i) => WAITING.includes(i.stage))) return loop;
  const read = await ctx.security.read(project.id, source).catch(() => null);
  if (read?.state !== "ok") return loop;
  const now = ctx.now();
  const leftOut = findingsLeftOut(items, read.findings, now);
  // Findings a fix session or a security automation works on are theirs, not a batch's.
  const elsewhere = ctx.security.inSessions?.(project.id) ?? new Set<string>();
  const open = new Set(read.findings.map(findingKey));
  const inSessions = [...elsewhere].filter((k) => open.has(k) && !leftOut.keys.has(k)).length;
  const claimed = new Set([...leftOut.keys.keys(), ...elsewhere]);
  const batch = pickFindings(read.findings, intake.minSeverity, intake.batchSize, claimed);
  if (batch.length === 0) return loop;
  const remaining =
    pickFindings(read.findings, intake.minSeverity, Number.MAX_SAFE_INTEGER, claimed).length -
    batch.length;
  const name = SECURITY_SOURCE_NAMES[source];
  const findings = batch.map((f) => ({ source: f.source, id: f.id }));
  ctx.store.createItem({
    projectId: project.id,
    workKey: batchKey(source, batch, now),
    title: batchTitle(source, batch),
    summary: `${securityFixBrief(batch, { remaining, max: 6_000 })}\n\n${findingIds(batch)}`.slice(
      0,
      8_000,
    ),
    source,
    // Typed already: a finding to fix is a bug, and no model is asked.
    stage: "backlog",
    type: "bug",
    classification: {
      type: "bug",
      confidence: "high",
      rationale: `Open ${name} findings at ${intake.minSeverity} or above, to fix`,
      by: "system",
      at: now.toISOString(),
    },
    trust: "admitted",
    author: null,
    issue: null,
    findings,
    findingResults: newFindingResults(batch),
    investigation: findingsInvestigation({ source, findings }, now),
    reason: null,
    note: `Taken in from ${name}: ${batch.length} open ${batch.length === 1 ? "finding" : "findings"} at ${intake.minSeverity} or above${remaining > 0 ? `, ${remaining} more for later batches` : ""}${leftOutNote(leftOut, inSessions)}; a person merges the result`,
  });
  return loop;
}

/** What earlier batches keep out of this one, for the item's note; empty when nothing. */
function leftOutNote({ counts }: FindingsLeftOut, inSessions: number): string {
  const parts = [
    inSessions > 0 ? `${inSessions} in a fix session` : null,
    counts.settling > 0 ? `${counts.settling} fixed and waiting for the next scan` : null,
    counts.left > 0 ? `${counts.left} left on purpose` : null,
    counts.rejected > 0 ? `${counts.rejected} in a rejected batch` : null,
    counts.tried > 0
      ? `${counts.tried} tried ${FINDING_ATTEMPTS_MAX} times and left to a person`
      : null,
  ].filter((p) => p !== null);
  return parts.length > 0 ? ` (not taken again: ${parts.join(", ")})` : "";
}

/** Each finding's id, for the builder's report of what it did with each. */
function findingIds(batch: readonly SecurityFinding[]): string {
  const lines = batch.map((f) => `- \`${f.id}\`: ${f.title.replace(/\s+/g, " ").slice(0, 120)}`);
  return ["Finding ids, for `factory_report_scan_findings`:", ...lines].join("\n").slice(0, 1_900);
}
