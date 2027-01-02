import { createHash } from "node:crypto";
import {
  type FactoryIntake,
  type FactoryItem,
  type FactoryItemStage,
  type FactoryLoop,
  FINDING_ATTEMPTS_MAX,
  findingKey,
  findingsSourceOf,
  type Project,
  pickFindings,
  SECURITY_CLAIM_DAYS,
  SECURITY_SOURCE_NAMES,
  type SecurityFinding,
  type SecuritySource,
  type SecuritySourceReport,
  securityFixBrief,
  type WorkTrust,
} from "@codefactory/contracts";
import type { FactoryContext } from "./context";
import { findingsInvestigation } from "./findings-batch";
import { type FindingsLeftOut, findingsLeftOut, newFindingResults } from "./findings-history";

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
  studio: boolean;
  jira: boolean;
  findings: FactoryIntake | null;
} {
  const picked = project.autonomyMode === "software_factory" ? project.factoryIntake : undefined;
  if (!picked) return { github: true, studio: false, jira: true, findings: null };
  return {
    github: picked.source === "github",
    studio: picked.source === "studio",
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
export const HOLDING: FactoryItemStage[] = [
  "candidate",
  "backlog",
  "building",
  "verifying",
  "watching",
  "escalated",
];
/** Stages whose findings stay taken for the claim window: the tool resolves them after a scan. */
export const RECENT: FactoryItemStage[] = ["merged", "failed"];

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
  const name = SECURITY_SOURCE_NAMES[source];
  // What this check did, so the factory can say why no new batch came in (`FactoryIntakeNote`).
  const note = (text: string, took = false) =>
    ctx.store.setIntakeNote(project.id, { source, took, text, at: ctx.now().toISOString() });
  const items = ctx.store.items(project.id).filter((i) => i.source === source);
  // One batch waits for an agent at a time; agents already at work keep theirs.
  const waiting = items.find((i) => WAITING.includes(i.stage));
  if (waiting) {
    note(`No new batch: "${waiting.title}" is still waiting for a free agent`);
    return loop;
  }
  const read = await ctx.security.read(project.id, source).catch(() => null);
  if (read?.state !== "ok") {
    note(unreadable(name, read));
    return loop;
  }
  const now = ctx.now();
  // Findings an automation run or a "Fix with a session" session holds are taken too.
  const elsewhere = new Set(
    (ctx.security.claims?.(project.id) ?? [])
      .filter((c) => c.holder !== "factory")
      .map((c) => findingKey(c)),
  );
  // What earlier batches did with each finding decides which to leave out (`findings-history.ts`).
  const leftOut = findingsLeftOut(items, read.findings, now);
  const claimed = new Set([...leftOut.keys.keys(), ...elsewhere]);
  const batch = pickFindings(read.findings, intake.minSeverity, intake.batchSize, claimed);
  if (batch.length === 0) {
    note(nothingToTake(name, read, intake, items, now, elsewhere, leftOut));
    return loop;
  }
  const remaining =
    pickFindings(read.findings, intake.minSeverity, Number.MAX_SAFE_INTEGER, claimed).length -
    batch.length;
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
    trust: findingsTrust(source),
    author: null,
    issue: null,
    findings,
    findingResults: newFindingResults(batch),
    investigation: findingsInvestigation({ source, findings }, now),
    reason: null,
    note: `Taken in from ${name}: ${batch.length} open ${batch.length === 1 ? "finding" : "findings"} at ${intake.minSeverity} or above${remaining > 0 ? `, ${remaining} more for later batches` : ""}${leftOutNote(leftOut)}${findingsTrust(source) === "trusted" ? "" : "; a person merges the result"}`,
  });
  note(
    `Took a batch of ${batch.length} ${batch.length === 1 ? "finding" : "findings"}${remaining > 0 ? `; ${remaining} more for later batches` : ""}`,
    true,
  );
  return loop;
}

/** Why a findings tool couldn't be read, in words for the panel. */
function unreadable(name: string, read: SecuritySourceReport | null): string {
  if (!read || read.state === "unconfigured") {
    return `${name} isn't set up: add its connection in Settings`;
  }
  if (read.state === "unlinked") return `This project isn't linked to ${name} yet`;
  return `Couldn't read ${name}: ${read.error ?? "no reason given"}`;
}

/**
 * Why a tool that was read gave no new batch: nothing open at the severity, or every such finding
 * is held by a batch, counted by why (in flight, merged or failed in the claim window).
 */
export function nothingToTake(
  name: string,
  read: Pick<SecuritySourceReport, "findings" | "total">,
  intake: Pick<FactoryIntake, "minSeverity">,
  items: readonly FactoryItem[],
  now: Date,
  /** Findings held by automation runs or fix sessions (`FindingClaims`). */
  elsewhere: ReadonlySet<string> = new Set(),
  /** What earlier batches did with each finding (`findings-history.ts`). */
  leftOut?: FindingsLeftOut,
): string {
  const open = pickFindings(read.findings, intake.minSeverity, Number.MAX_SAFE_INTEGER, new Set());
  if (open.length === 0) {
    return `No open ${name} findings at ${intake.minSeverity} or above (${read.total} open in all)`;
  }
  const since = now.getTime() - SECURITY_CLAIM_DAYS * 86_400_000;
  const holder = new Map<string, "in flight" | "merged" | "failed">();
  for (const item of items) {
    const recent = !(Date.parse(item.finishedAt ?? item.updatedAt) < since);
    const why = HOLDING.includes(item.stage)
      ? "in flight"
      : recent && (item.stage === "merged" || item.stage === "failed")
        ? item.stage
        : null;
    if (why) for (const f of item.findings) holder.set(findingKey(f), why);
  }
  const counts = { "in flight": 0, merged: 0, failed: 0, elsewhere: 0, history: 0 };
  for (const f of open) {
    const why = holder.get(findingKey(f));
    if (why) counts[why]++;
    else if (elsewhere.has(findingKey(f))) counts.elsewhere++;
    else if (leftOut?.keys.has(findingKey(f))) counts.history++;
  }
  const parts = [
    counts["in flight"] && `${counts["in flight"]} in batches in flight`,
    counts.merged && `${counts.merged} in batches merged`,
    counts.failed && `${counts.failed} in batches that failed`,
    counts.elsewhere && `${counts.elsewhere} being fixed by an automation or a session`,
    counts.history &&
      `${counts.history} left on purpose, in a rejected batch, or tried ${FINDING_ATTEMPTS_MAX} times`,
  ].filter(Boolean);
  const window =
    counts.merged || counts.failed
      ? ` (merged and failed batches hold theirs for ${SECURITY_CLAIM_DAYS} days)`
      : "";
  return `All ${open.length} open ${name} findings at ${intake.minSeverity} or above are already taken: ${parts.join(", ")}${window}`;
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

/** What earlier batches keep out of this one, for the item's note; empty when nothing. */
function leftOutNote({ counts }: FindingsLeftOut): string {
  const parts = [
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
