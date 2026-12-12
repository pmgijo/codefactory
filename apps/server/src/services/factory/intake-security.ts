import { createHash } from "node:crypto";
import {
  type FactoryIntake,
  type FactoryItem,
  type FactoryItemStage,
  type FactoryLoop,
  findingKey,
  findingsSourceOf,
  type Project,
  pickFindings,
  SECURITY_CLAIM_DAYS,
  SECURITY_SOURCE_NAMES,
  type SecurityFinding,
  type SecuritySource,
  securityFixBrief,
  type WorkTrust,
} from "@codefactory/contracts";
import type { FactoryContext } from "./context";
import { findingsInvestigation } from "./findings-batch";

/**
 * The Automated Workflow's intake from one findings tool (§10.1 Intake, `Project.factoryIntake`):
 * Snyk, SonarQube or Wiz, never mixed. Each work item is one batch of that tool's open findings at
 * the chosen severity or above, sized for one pull request (`pickFindings`), typed as a bug without
 * a model call, with no GitHub issue (the finding lives in its tool). Snyk and SonarQube batches are
 * trusted, so they merge by themselves when auto-merge is on; Wiz batches are admitted: a person
 * merges them (`findingsTrust`). It starts at the fix: the scan is its evidence, so there is no Reproduce step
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

/**
 * Findings tools whose batches the factory trusts (decided 2026-12-12): with auto-merge on, their
 * fixes merge by themselves once every merge check passes, as trusted issues do. A Wiz batch is
 * admitted: a person merges it.
 */
export const TRUSTED_FINDINGS: ReadonlySet<SecuritySource> = new Set(["snyk", "sonar"]);

/** How far the factory trusts a batch from `source` (`TRUSTED_FINDINGS`). */
export function findingsTrust(source: SecuritySource): WorkTrust {
  return TRUSTED_FINDINGS.has(source) ? "trusted" : "admitted";
}

/** Stages of an item waiting for an agent: while one is there, no new batch is taken. */
const WAITING: FactoryItemStage[] = ["candidate", "backlog"];
/** Stages of work in flight, or with an open pull request: their findings stay taken. */
const HOLDING: FactoryItemStage[] = [
  "candidate",
  "backlog",
  "building",
  "verifying",
  "watching",
  "escalated",
];
/** Stages whose findings stay taken for the claim window: the tool resolves them after a scan. */
const RECENT: FactoryItemStage[] = ["merged", "failed"];

/** Findings that items from `source` hold: in flight, or merged or failed in the claim window. */
export function claimedFindings(items: readonly FactoryItem[], now: Date): Set<string> {
  const since = now.getTime() - SECURITY_CLAIM_DAYS * 86_400_000;
  const claimed = new Set<string>();
  for (const item of items) {
    const at = Date.parse(item.finishedAt ?? item.updatedAt);
    const holds = HOLDING.includes(item.stage) || (RECENT.includes(item.stage) && !(at < since));
    if (holds) for (const f of item.findings) claimed.add(findingKey(f));
  }
  return claimed;
}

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
  trustFindingsBatches(ctx, project);
  const source = findingsSourceOf(intake.source);
  if (!source || !ctx.security) return loop;
  const items = ctx.store.items(project.id).filter((i) => i.source === source);
  // One batch waits for an agent at a time; agents already at work keep theirs.
  if (items.some((i) => WAITING.includes(i.stage))) return loop;
  const read = await ctx.security.read(project.id, source).catch(() => null);
  if (read?.state !== "ok") return loop;
  const now = ctx.now();
  const claimed = claimedFindings(items, now);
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
    summary: securityFixBrief(batch, { remaining, max: 7_000 }).slice(0, 8_000),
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
    trust: findingsTrust(source),
    author: null,
    issue: null,
    findings,
    investigation: findingsInvestigation({ source, findings }, now),
    reason: null,
    note: `Taken in from ${name}: ${batch.length} open ${batch.length === 1 ? "finding" : "findings"} at ${intake.minSeverity} or above${remaining > 0 ? `, ${remaining} more for later batches` : ""}${findingsTrust(source) === "trusted" ? "" : "; a person merges the result"}`,
  });
  return loop;
}

/**
 * Batches from a trusted findings tool taken in while it wasn't trusted yet (before 2026-12-12)
 * and still in flight become trusted, so the merge queue takes them once every check passes.
 * Finished batches stay as they were. Returns how many changed.
 */
export function trustFindingsBatches(ctx: FactoryContext, project: Project): number {
  const stale = ctx.store
    .items(project.id, HOLDING)
    .filter((i) => i.trust === "admitted" && TRUSTED_FINDINGS.has(i.source as SecuritySource));
  for (const item of stale) ctx.store.updateItem(item.id, (i) => ({ ...i, trust: "trusted" }));
  return stale.length;
}
