import type {
  StudioCapability,
  StudioDispute,
  StudioDoc,
  StudioScan,
} from "@codefactory/contracts";
import { withNotesInStory } from "./build-notes";
import { breakdownEpics } from "./changes";
import { searchCode, searchTerms, unitsOf } from "./code-index";
import { type DebateLog, debate } from "./debate";
import type { StudioService } from "./studio-service";
import { BreakdownAnswer, breakdownBrief, describeBreakdown, SYNTH_SYSTEM } from "./synth-prompts";
import type { visionForScan } from "./vision";

/** The other confirmed gaps of a run: each becomes work of its own, so no breakdown plans it. */
export function plannedApart(
  cp: NonNullable<StudioScan["checkpoint"]>,
  id: string,
): StudioCapability[] {
  return cp.proposed
    .flatMap((d) => d.capabilities)
    .filter((c) => c.id !== id && c.state !== "built" && c.gap && !cp.unsure.includes(c.id));
}

/** Debate one capability's breakdown; its epics in place, or null when the panel failed. */
export async function breakDown(
  studio: StudioService,
  projectId: string,
  runId: string,
  log: DebateLog,
  doc: StudioDoc,
  domain: string,
  cap: StudioCapability,
  vision: ReturnType<typeof visionForScan>,
  /** Gaps the same run plans on their own. */
  apart: StudioCapability[] = [],
): Promise<{ cap: StudioCapability; turns: string[]; disputes: StudioDispute[] } | null> {
  // The breakdown reads the same code the check found, so the codebase specialist can cite it.
  const root = studio.deps.project(projectId).path;
  const units = unitsOf(doc.appProfiles.filter((p) => p.status === "done"));
  const mine = doc.evidence.filter((e) => e.capabilityId === cap.id || cap.evidence.includes(e.id));
  const code = searchCode(root, units, searchTerms(cap, mine));
  const brief = breakdownBrief(doc, domain, cap, vision, code, apart);
  const result = await debate(studio, log, {
    projectId,
    runId,
    about: cap.name,
    capabilityId: cap.id,
    job: "studio.breakdown",
    system: SYNTH_SYSTEM,
    brief,
    material: brief.slice(brief.indexOf("## The capability")),
    schema: BreakdownAnswer,
    describe: describeBreakdown,
    // The people it is for and the code it lands in; the policy angle when sources state rules.
    critics: mine.some((e) => e.kind === "rule")
      ? ["users", "codebase", "policy"]
      : ["users", "codebase"],
    users: doc.scans.find((s) => s.id === runId)?.users ?? [],
  });
  if ("error" in result) return null;
  const had = new Set(cap.epics.map((e) => e.id));
  const epics = breakdownEpics(cap, result.answer)
    .map((e) => (had.has(e.id) ? e : withNotesInStory(e)))
    .map((e) => (e.decision ? e : { ...e, decision: result.decision }));
  return {
    cap: { ...cap, epics, decision: cap.decision ?? result.decision },
    turns: result.turns,
    disputes: result.disputes,
  };
}
