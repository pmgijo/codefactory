import { randomUUID } from "node:crypto";
import {
  STUDIO_DECIDED_CHANGES_KEPT,
  type StudioCapability,
  StudioChange,
  type StudioDoc,
  type StudioDomain,
  type StudioScan,
} from "@codefactory/contracts";
import { dedupeChanges } from "./change-dedupe";
import { countBacklog, diffMap, tagEvidence } from "./changes";
import { gapWork, isFact, withFacts } from "./facts";
import type { StudioService } from "./studio-service";
import type { MapAnswer } from "./synth-prompts";

/** How a synthesis run ends: the map it settled, as a direct fill or as changes to review. */

export type SettleContext = {
  merges: Map<string, string[]>;
  conflicts: MapAnswer["conflicts"];
  turns: (id: string) => string[];
  summary: string;
  failed: number;
  direct?: boolean;
  disputes: NonNullable<StudioScan["checkpoint"]>["disputes"];
  /**
   * A whole-map run replaces every change still waiting from earlier runs, so a re-run never
   * stacks a second set on the first. A focused run or a breakdown replaces only the waiting
   * changes it proposes again.
   */
  replacesAll?: boolean;
  /** Changes already built and passed through the value gate; built here when absent. */
  prebuilt?: StudioChange[];
  /** What the value gate left out, kept on the run. */
  leftOut?: StudioScan["leftOut"];
  /** How many changes the panel proposed and how many passed the value gate. */
  funnel?: StudioScan["funnel"];
};

/** What makes two proposed changes the same change, whichever run proposed them. */
const sameChange = (c: StudioChange) =>
  [
    c.op,
    c.domain,
    c.capabilityId ?? "",
    c.epicId ?? "",
    c.storyId ?? "",
    c.title.toLowerCase(),
  ].join("|");

/** Whether a run fills the map directly (a lone breakdown) rather than proposing changes. */
export const fillsDirectly = (_doc: StudioDoc, ctx: SettleContext) => ctx.direct === true;

/**
 * On an empty map, only what the code shows is already built goes straight on, as the map's
 * baseline (with no epics: nothing to build there). Everything still to build, and every epic and
 * story, waits in Review like any other change.
 */
export function baselineOf(proposed: StudioDomain[]): StudioDomain[] {
  return proposed
    .map((d) => ({
      ...d,
      capabilities: d.capabilities
        .filter((c) => c.state === "built")
        .map((c) => ({ ...c, epics: [], decision: null })),
    }))
    .filter((d) => d.capabilities.length > 0);
}

// What the code already does goes straight on the map; only what's still to build is reviewed.
const baseOf = (doc: StudioDoc, proposed: StudioDomain[]) =>
  withFacts(doc, doc.domains.length === 0 ? baselineOf(proposed) : doc.domains, proposed);

/** A partly built capability placed on the map this run, with no work proposed: its gap as work. */
function gapChanges(
  doc: StudioDoc,
  proposed: StudioDomain[],
  runId: string,
  changes: StudioChange[],
) {
  const before = new Set(doc.domains.flatMap((d) => d.capabilities.map((c) => c.id)));
  return proposed.flatMap((d) =>
    d.capabilities.flatMap((c) => {
      if (before.has(c.id) || !isFact(doc, c) || c.epics.length > 0) return [];
      if (changes.some((x) => x.capabilityId === c.id)) return [];
      const work = gapWork(runId, randomUUID(), d.name, c);
      return work ? [work] : [];
    }),
  );
}

/** The changes a run proposes: the map's differences, then what waits on the person. */
export function buildChanges(
  doc: StudioDoc,
  proposed: StudioDomain[],
  runId: string,
  ctx: SettleContext,
): StudioChange[] {
  const direct = fillsDirectly(doc, ctx);
  const changes: StudioChange[] = direct
    ? []
    : diffMap(baseOf(doc, proposed), proposed, {
        runId,
        merges: ctx.merges,
        conflicts: ctx.conflicts,
        turns: ctx.turns,
      });
  // What the panel couldn't settle waits for the person even when the map went straight in.
  const disputes: StudioChange[] = ctx.disputes.map((x) =>
    StudioChange.parse({
      id: randomUUID(),
      runId,
      op: "dispute",
      domain: proposed.find((d) => d.capabilities.some((c) => c.id === x.capabilityId))?.name ?? "",
      capabilityId: x.capabilityId,
      title: x.title,
      why: `Only you can settle this for ${x.about}. Pick the option to go with; the next synthesis follows it.`,
      positions: x.positions,
      debate: x.turns.slice(0, 12),
    }),
  );
  if (!direct) changes.push(...gapChanges(doc, proposed, runId, changes));
  changes.push(...disputes);
  return changes;
}

/** End the run: fill an empty map directly, or turn the proposal into changes to review. */
export function settleRun(
  studio: StudioService,
  projectId: string,
  runId: string,
  doc: StudioDoc,
  proposed: StudioDomain[],
  ctx: SettleContext,
): void {
  const direct = fillsDirectly(doc, ctx);
  const changes = ctx.prebuilt ?? buildChanges(doc, proposed, runId, ctx);
  const disputes = changes.filter((c) => c.op === "dispute");
  const failedLine =
    ctx.failed > 0
      ? ` ${ctx.failed} capabilit${ctx.failed === 1 ? "y" : "ies"} couldn't be broken down; use Break down on ${ctx.failed === 1 ? "it" : "them"}.`
      : "";
  studio.update(projectId, (d) => {
    const run = d.scans.find((s) => s.id === runId);
    if (run?.status !== "running") return d;
    const first = !direct && d.domains.length === 0;
    const domains = direct ? proposed : baseOf(d, proposed);
    const summary = direct
      ? `${ctx.summary || "The map is in."}${disputes.length ? ` ${disputes.length} questions need your decision.` : ""}${failedLine}`
      : changes.length > 0
        ? `${first ? `${countBuilt(domains)} capabilities the code already does are on the map. ` : ""}${changes.length} changes to review${disputes.length ? `, ${disputes.length} of them for your decision` : ""}.${failedLine}`
        : `Nothing to change: the map already matches the evidence.${failedLine}`;
    const decidedChanges = d.changes.filter((c) => c.status !== "pending");
    return {
      ...d,
      domains,
      evidence: direct || first ? tagEvidence(d.evidence, domains) : d.evidence,
      changes: dedupeChanges([
        ...changes,
        ...d.changes.filter(
          (c) =>
            c.status === "pending" &&
            !ctx.replacesAll &&
            !changes.some((n) => sameChange(n) === sameChange(c)),
        ),
        ...decidedChanges.slice(0, STUDIO_DECIDED_CHANGES_KEPT),
      ]),
      scans: d.scans.map((s) =>
        s.id === runId
          ? {
              ...s,
              status: "done" as const,
              step: null,
              stepAt: null,
              checkpoint: null,
              summary,
              changes: changes.length,
              leftOut: ctx.leftOut ?? [],
              funnel: ctx.funnel ?? null,
              counts: countBacklog(domains),
              finishedAt: studio.now().toISOString(),
            }
          : s,
      ),
    };
  });
}

export function findCap(domains: StudioDomain[], id: string) {
  for (const d of domains) {
    const c = d.capabilities.find((x) => x.id === id);
    if (c) return { d, c };
  }
  return null;
}

export function replaceCap(domains: StudioDomain[], cap: StudioCapability): StudioDomain[] {
  return domains.map((d) => ({
    ...d,
    capabilities: d.capabilities.map((c) => (c.id === cap.id ? cap : c)),
  }));
}

const countBuilt = (domains: StudioDomain[]) =>
  domains.reduce((n, d) => n + d.capabilities.length, 0);
