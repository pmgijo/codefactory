import type { OverviewAnalysis, OverviewStepKey, StudioDoc } from "@codefactory/contracts";

/**
 * A project's Product Studio record as Home shows it: which of the four steps are done, and
 * counts. The rules are the studio pages' own (`studio-steps.ts` in the web app). Null when the
 * studio was never used on the project.
 */
export function studioSummary(input: {
  doc: StudioDoc;
  /** Goals in the vision file. */
  goals: number;
  /** Whether the repository has code to read; asked only when it hasn't been read. */
  hasCode: () => boolean;
  /** Whether a current app known by its code has been mapped; asked only when there is one. */
  legacyMapped: () => boolean;
  /** True while a background job runs for the project. */
  working: boolean;
}): OverviewAnalysis | null {
  const { doc } = input;
  const used =
    doc.codebase ||
    doc.currentApp ||
    doc.sources.length ||
    doc.scans.length ||
    doc.domains.length ||
    doc.vision.talk;
  if (!used) return null;
  const caps = doc.domains.flatMap((d) => d.capabilities);
  const stories = caps.flatMap((c) => c.epics.flatMap((e) => e.stories));
  const decisions = doc.changes.filter((c) => c.status === "pending").length;
  const codeRead = doc.codebase?.status === "done" || !input.hasCode();
  const older = doc.start === "modernise" || Boolean(doc.currentApp);
  const olderRead =
    !older ||
    doc.currentApp?.status === "done" ||
    (doc.sources.some((s) => s.kind === "legacy") && input.legacyMapped());
  // While a comparison runs, that is the step to show, whatever an earlier one left to decide.
  const comparing = doc.scans[0]?.status === "running";
  const compared = !comparing && doc.scans.some((s) => s.status === "done");
  const done: Record<OverviewStepKey, boolean> = {
    discovery: codeRead && olderRead && input.goals > 0,
    gaps: compared,
    decisions: compared && decisions === 0,
    backlog: stories.some((s) => s.status === "handed"),
  };
  const keys: OverviewStepKey[] = ["discovery", "gaps", "decisions", "backlog"];
  const now = keys.find((k) => !done[k]);
  // Until the map exists, what reading the code found says how much is built.
  const read = (doc.codebase?.asIs ?? []).flatMap((area) => area.capabilities);
  const states: string[] =
    caps.length > 0
      ? caps.map((c) => c.state)
      : read.map((c) => (c.unfinished.length > 0 ? "partial" : "built"));
  const n = (state: string) => states.filter((s) => s === state).length;
  return {
    steps: keys.map((key) => ({ key, state: done[key] ? "done" : key === now ? "now" : "todo" })),
    working: input.working,
    built: n("built"),
    partial: n("partial"),
    missing: states.length - n("built") - n("partial"),
    decisions,
    ready: stories.filter((s) => s.status === "accepted").length,
    areas: areaProgress(doc),
  };
}

/** How many areas have had their gap analysis; null until one has, or once a run covered them all. */
function areaProgress(doc: StudioDoc): OverviewAnalysis["areas"] {
  if (doc.scans.some((s) => s.status === "done" && !s.areaId && !s.focus)) return null;
  const areas = doc.areas.filter((a) => a.kind === "area");
  const done = areas.filter((a) =>
    doc.areaWork.some((w) => w.areaId === a.id && w.finishedAt && w.status === "done"),
  ).length;
  return done > 0 ? { done, total: areas.length } : null;
}
