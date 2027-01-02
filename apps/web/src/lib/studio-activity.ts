import type { StudioView } from "@codefactory/contracts";

/**
 * What Studio is doing in the background, per step of the sidebar, in plain words: Discovery
 * (reading either app, matching, comparing, sources, the vision draft) and Gap analysis
 * (Synthesize). A step that stopped on an error says so; one with nothing going on says nothing.
 */

export interface StudioActivity {
  state: "working" | "failed";
  text: string;
}

const of = (n: number, total: number, what: string) => `${n} of ${total} ${what}`;

export function discoveryActivity(view: StudioView | undefined): StudioActivity | null {
  if (!view) return null;
  const { doc, legacy } = view;
  const working = (text: string): StudioActivity => ({ state: "working", text });
  if (doc.codebase?.status === "indexing")
    return working(`Reading the new app: ${doc.codebase.step ?? "working"}`);
  if (doc.legacyCheck?.status === "checking")
    return working(`Old app: ${doc.legacyCheck.step ?? "checking what changed"}`);
  const scanning = legacy.scans.filter((s) => s.status === "scanning").length;
  if (scanning > 0)
    return working(
      `Reading the old app: ${of(legacy.inventory.length, legacy.modules.length, "modules")} read`,
    );
  if (doc.legacyMatch?.status === "matching")
    return working(doc.legacyMatch.step ?? "Matching the old app to the new one");
  const checking = doc.parity.filter((p) => p.status === "checking");
  if (checking.length > 0) {
    const batch = doc.parity.filter((p) => p.startedAt === checking[0]?.startedAt);
    return working(
      `Comparing the two apps: ${of(batch.length - checking.length, batch.length, "capabilities")}`,
    );
  }
  if (doc.scopeTagging?.status === "tagging")
    return working(doc.scopeTagging.step ?? "Tagging what each app does by product and journey");
  // Placing old features in business areas runs after tagging, shown by its step alone.
  if (doc.scopeTagging?.status === "done" && doc.scopeTagging.step)
    return working(doc.scopeTagging.step);
  if (doc.currentApp?.status === "reading") return working("Reading the old app's website");
  if (doc.currentApp?.status === "comparing")
    return working("Checking the old app's website against the new app");
  if (
    doc.sources.some((s) => s.evidence?.status === "reading") ||
    doc.codeEvidence?.status === "reading"
  )
    return working("Reading the sources");
  if (doc.vision.draft?.status === "drafting") return working("Drafting the vision");
  if (doc.codebase?.status === "failed")
    return {
      state: "failed",
      text: `Reading the new app stopped: ${doc.codebase.error ?? "try again"}`,
    };
  if (doc.legacyMatch?.status === "failed")
    return { state: "failed", text: `Matching stopped: ${doc.legacyMatch.error ?? "try again"}` };
  return null;
}

export function gapActivity(view: StudioView | undefined): StudioActivity | null {
  if (!view) return null;
  const { doc } = view;
  const run = doc.scans.find((s) => s.status === "running");
  if (run) {
    const p = run.progress;
    return {
      state: "working",
      text: `Synthesize: ${run.step ?? "working"}${p ? ` (${of(p.done, p.total, "done")})` : ""}`,
    };
  }
  const area = doc.areaWork.find((w) => w.status === "reading" || w.status === "analysing");
  if (area) return { state: "working", text: `Planning an area: ${area.step ?? "working"}` };
  const last = [...doc.scans].sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  if (last?.status === "failed")
    return { state: "failed", text: `Synthesize stopped: ${last.error ?? "try again"}` };
  return null;
}

/** The compare's activity alone: what Gap analysis shows while it runs. */
export function compareActivity(view: StudioView | undefined): StudioActivity | null {
  if (!view) return null;
  const checking = view.doc.parity.filter((p) => p.status === "checking");
  if (checking.length === 0) return null;
  const batch = view.doc.parity.filter((p) => p.startedAt === checking[0]?.startedAt);
  return {
    state: "working",
    text: `Comparing the two apps: ${of(batch.length - checking.length, batch.length, "capabilities")}`,
  };
}

/**
 * The same activity as the sidebar's dots, per step of the row over Studio's pages: the compare
 * on Gap analysis, the rest of Discovery's reading on Discovery, a synthesis on Plan.
 */
export function phaseActivity(view: StudioView | undefined): Record<string, StudioActivity | null> {
  if (!view) return {};
  const withoutCompare = { ...view, doc: { ...view.doc, parity: [] } } as StudioView;
  return {
    understand: discoveryActivity(withoutCompare),
    parity: compareActivity(view),
    compare: gapActivity(view),
  };
}
