import { randomUUID } from "node:crypto";
import {
  STUDIO_CODE_SOURCE,
  STUDIO_DECIDED_CHANGES_KEPT,
  type StudioCapability,
  StudioChange,
  type StudioDoc,
  type StudioDomain,
  type StudioScan,
} from "@codefactory/contracts";
import { dedupeChanges } from "./change-dedupe";
import { countBacklog, diffMap, heldBack, tagEvidence } from "./changes";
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
   * stacks a second set on the first. A focused run or a breakdown replaces only what waits on
   * the capabilities it proposes work for again.
   */
  replacesAll?: boolean;
  /** An area's run went through all of these capabilities: what waited on them is replaced. */
  replaces?: Set<string>;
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

const GAP_OPS: StudioChange["op"][] = ["add-capability", "add-epic", "dispute", "conflict"];

/**
 * The changes from earlier runs that still wait after a run over one area. Work proposed afresh for
 * a capability takes the place of the gaps and questions waiting on it, however they were worded;
 * a run that only asks something, or that failed there, takes nothing away. What a customer signal
 * brought stays, as no gap run proposes it again (its run id is `signal:…`).
 */
export function stillWaiting(
  waiting: StudioChange[],
  fresh: StudioChange[],
  replaced: Set<string> = new Set(),
  /** Earlier runs over the same area: whatever they left waiting is replaced. */
  earlier: Set<string> = new Set(),
): StudioChange[] {
  const same = new Set(fresh.map(sameChange));
  const redone = new Set(fresh.flatMap((c) => (c.op === "add-epic" ? [c.capabilityId] : [])));
  return waiting.filter(
    (c) =>
      !same.has(sameChange(c)) &&
      !earlier.has(c.runId) &&
      !(
        !c.runId.startsWith("signal:") &&
        c.capabilityId &&
        (replaced.has(c.capabilityId) || (redone.has(c.capabilityId) && GAP_OPS.includes(c.op)))
      ),
  );
}

/** The runs before this one over the same area; none for a run over the whole product. */
function earlierRuns(doc: StudioDoc, runId: string): Set<string> {
  const area = doc.scans.find((s) => s.id === runId)?.areaId;
  return new Set(
    doc.scans.flatMap((s) => (area && s.areaId === area && s.id !== runId ? [s.id] : [])),
  );
}

/**
 * Whether a conflict the panel named is one for the person: every side quotes someone saying what
 * the product should do. The code and the old app only show how it is today, so a side that rests
 * on them is the gap itself, said as a question.
 */
export function isConflict(doc: StudioDoc, conflict: MapAnswer["conflicts"][number]): boolean {
  const notAsking = new Set(
    doc.sources
      .filter((s) => s.kind === "site" || s.use === "style" || s.use === "background")
      .map((s) => s.id),
  );
  return conflict.sides.every((side) => {
    const from = doc.evidence.find((e) => e.id === side.evidenceId)?.sourceId;
    return from !== undefined && from !== STUDIO_CODE_SOURCE && !notAsking.has(from);
  });
}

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

/**
 * The settled map without the gaps the code check couldn't confirm: a new capability drops out,
 * one on the map stays as it was. They are listed on the run, to look at by hand, and `unsure`
 * names them, so a gap the map already held isn't proposed as work either. One the person or the
 * check against the vision turned down as built is confirmed by that, and stays a gap.
 */
export function withoutUnsure(
  doc: StudioDoc,
  cp: NonNullable<StudioScan["checkpoint"]>,
): { proposed: StudioDomain[]; unconfirmed: StudioScan["leftOut"]; unsure: Set<string> } {
  const onMap = new Map(doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c] as const)));
  const known = (id: string) => {
    const was = onMap.get(id);
    return was !== undefined && was.gap !== null && heldBack(was);
  };
  const unsure = new Set(cp.unsure.filter((id) => !known(id)));
  const asked = new Set(cp.unsure);
  const unconfirmed: StudioScan["leftOut"] = [];
  const proposed = cp.proposed
    .map((d) => ({
      ...d,
      capabilities: d.capabilities.flatMap((c) => {
        if (!asked.has(c.id)) return [c];
        if (unsure.has(c.id))
          unconfirmed.push({
            title: `${c.name}: ${c.gap?.line ?? ""}`.slice(0, 400),
            why: NOT_CONFIRMED,
          });
        const was = onMap.get(c.id);
        return was ? [was] : [];
      }),
    }))
    .filter((d) => d.capabilities.length > 0);
  return { proposed, unconfirmed, unsure };
}
export const NOT_CONFIRMED = "Not confirmed in the code";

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
        conflicts: ctx.conflicts.filter((k) => isConflict(doc, k)),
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
      why:
        x.context ||
        `About ${x.about.replace(/^The map/, "the map")}. The next gap analysis follows what you pick.`,
      positions: x.positions,
      risk: x.risk,
      debate: x.turns.slice(0, 12),
    }),
  );
  if (!direct) changes.push(...gapChanges(doc, proposed, runId, changes));
  changes.push(...disputes);
  // Accepting a new capability's work puts the capability on the map too: one decision, not two.
  const withWork = new Set(changes.flatMap((c) => (c.op === "add-epic" ? [c.capabilityId] : [])));
  return changes.filter((c) => c.op !== "add-capability" || !withWork.has(c.capabilityId));
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/**
 * Work named after a gap's own sentence can be longer than a title may be, and one such title
 * would refuse the whole result at the very end of a run.
 */
const fitChange = (c: StudioChange): StudioChange => ({ ...c, title: cut(c.title, 400) });
const fitLeftOut = (all: StudioScan["leftOut"]): StudioScan["leftOut"] =>
  all
    .filter((l) => l.title)
    .slice(0, 500)
    .map((l) => ({ title: cut(l.title, 400), why: cut(l.why, 400) }));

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
  const changes = (ctx.prebuilt ?? buildChanges(doc, proposed, runId, ctx)).map(fitChange);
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
        ...(ctx.replacesAll
          ? []
          : stillWaiting(
              d.changes.filter((c) => c.status === "pending"),
              changes,
              ctx.replaces,
              earlierRuns(d, runId),
            )),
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
              leftOut: fitLeftOut(ctx.leftOut ?? []),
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
