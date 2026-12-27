import { randomUUID } from "node:crypto";
import {
  addStudioUsage,
  STUDIO_DEBATE_TURNS_KEPT,
  STUDIO_DECIDED_CHANGES_KEPT,
  STUDIO_NO_USAGE,
  STUDIO_SCANS_KEPT,
  type StudioCapability,
  type StudioDebateTurn,
  type StudioDoc,
  type StudioDomain,
  type StudioScan,
  type StudioUsage,
  type StudioView,
} from "@codefactory/contracts";
import { conflict, notFound } from "../errors";
import { eachLimited } from "./ask";
import {
  breakdownEpics,
  countBacklog,
  diffMap,
  mergesOf,
  proposeMap,
  tagEvidence,
} from "./changes";
import { type DebateLog, debate } from "./debate";
import type { StudioService } from "./studio-service";
import {
  BreakdownAnswer,
  breakdownBrief,
  describeBreakdown,
  describeMap,
  evidenceLines,
  MapAnswer,
  mapBrief,
  SYNTH_SYSTEM,
} from "./synth-prompts";
import { visionForScan } from "./vision";

/** Capabilities broken down at the same time. */
const BREAKDOWN_LANES = 3;

/**
 * A synthesis: the one step that changes the map. It reads new and changed sources into evidence,
 * has the specialist panel debate the map over all the evidence and the code, then debates the
 * breakdown of each capability that is partly built or missing into epics and stories. On an empty
 * map the result goes straight in; after that it becomes one set of changes for the person to
 * accept or reject, so ten sources never mean ten reworks. "Break down" runs the second part for
 * one capability.
 */
export class StudioSynthesis {
  constructor(private readonly studio: StudioService) {}

  /** Start a synthesis (or one capability's breakdown); 409 `studio_scan_running` while one runs. */
  run(projectId: string, focus: string, capabilityId: string | null): StudioView {
    if (this.studio.isRunning(projectId, "scan")) {
      throw conflict("A synthesis is already running", "studio_scan_running");
    }
    const doc = this.studio.doc(projectId);
    const cap = capabilityId ? findCap(doc.domains, capabilityId) : null;
    if (capabilityId && !cap) {
      throw notFound(`No capability ${capabilityId}`, "studio_capability_not_found");
    }
    const run: StudioScan = {
      id: randomUUID(),
      status: "running",
      startedAt: this.at(),
      finishedAt: null,
      read: [],
      summary: cap ? `Breaking down ${cap.c.name}` : focus ? `Synthesizing ${focus}` : "",
      error: null,
      step: "Reading new and changed sources into evidence",
      counts: null,
      progress: null,
      debate: [],
      usage: STUDIO_NO_USAGE,
      changes: 0,
      focus: cap ? cap.c.name : focus,
    };
    this.studio.update(projectId, (d) => ({
      ...d,
      scans: [run, ...d.scans].slice(0, STUDIO_SCANS_KEPT),
    }));
    this.studio.runInBackground(projectId, "scan", async () => {
      try {
        if (cap) await this.breakDownOne(projectId, run.id, capabilityId as string);
        else await this.synthesize(projectId, run.id, focus);
      } catch (error) {
        this.fail(projectId, run.id, String(error));
      }
    });
    return this.studio.view(projectId);
  }

  private async synthesize(projectId: string, runId: string, focus: string): Promise<void> {
    const log = this.log(projectId, runId);
    const read = await this.studio.evidence.refresh(projectId, log.usage, (s) =>
      this.step(projectId, runId, s),
    );
    this.patch(projectId, runId, { read });
    const doc = this.studio.doc(projectId);
    if (doc.evidence.length === 0) {
      this.fail(
        projectId,
        runId,
        "There's no evidence to synthesize yet: add a source, or check that the code could be read.",
      );
      return;
    }
    const vision = visionForScan(this.studio.deps.project(projectId));
    this.step(projectId, runId, "The panel is debating the map");
    const mapped = await debate(this.studio, log, {
      projectId,
      runId,
      about: focus ? `The map: ${focus}` : "The map",
      capabilityId: null,
      job: "studio.map",
      system: SYNTH_SYSTEM,
      brief: mapBrief(doc, vision, focus),
      material: `## Evidence\n${evidenceLines(doc, doc.evidence)}`,
      schema: MapAnswer,
      describe: describeMap,
    });
    if ("error" in mapped) {
      this.fail(projectId, runId, `The panel couldn't settle the map: ${mapped.error}`);
      return;
    }
    const mapTurns = mapped.turns;
    let proposed = proposeMap(doc.domains, mapped.answer, focus.length > 0);
    const merges = mergesOf(doc.domains, mapped.answer, proposed);
    // Capabilities the map settled carry the panel's decision.
    proposed = proposed.map((d) => ({
      ...d,
      capabilities: d.capabilities.map((c) =>
        mapped.answer.domains.some((x) => x.capabilities.some((y) => y.name === c.name))
          ? { ...c, decision: c.decision ?? mapped.decision }
          : c,
      ),
    }));

    // Break down each capability that is partly built or missing and has no epics, or new evidence.
    const before = new Map(doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c])));
    const targets = proposed.flatMap((d) =>
      d.capabilities
        .filter((c) => c.state !== "built")
        .filter((c) => {
          const was = before.get(c.id);
          return (
            !was || was.epics.length === 0 || c.evidence.some((e) => !was.evidence.includes(e))
          );
        })
        .filter(
          (c) =>
            !focus ||
            mapped.answer.domains.some((x) => x.capabilities.some((y) => y.name === c.name)),
        )
        .map((c) => ({ domain: d.name, cap: c })),
    );
    const turnsByCap = new Map<string, string[]>();
    let done = 0;
    let failed = 0;
    this.patch(projectId, runId, { progress: { done: 0, total: targets.length } });
    const withMap = { ...doc, domains: proposed };
    await eachLimited(targets, BREAKDOWN_LANES, async ({ domain, cap }) => {
      this.step(projectId, runId, `The panel is breaking down ${domain} › ${cap.name}`);
      const result = await this.breakdown(projectId, runId, log, withMap, domain, cap, vision);
      if (result) {
        turnsByCap.set(cap.id, result.turns);
        proposed = replaceCap(proposed, result.cap);
      } else failed++;
      done++;
      this.patch(projectId, runId, { progress: { done, total: targets.length } });
    });
    this.settle(projectId, runId, doc, proposed, {
      merges,
      conflicts: mapped.answer.conflicts,
      turns: (id) => [...mapTurns, ...(turnsByCap.get(id) ?? [])],
      summary: mapped.answer.summary,
      failed,
    });
  }

  private async breakDownOne(projectId: string, runId: string, capabilityId: string) {
    const log = this.log(projectId, runId);
    const read = await this.studio.evidence.refresh(projectId, log.usage, (s) =>
      this.step(projectId, runId, s),
    );
    this.patch(projectId, runId, { read, progress: { done: 0, total: 1 } });
    const doc = this.studio.doc(projectId);
    const found = findCap(doc.domains, capabilityId);
    if (!found) {
      this.fail(projectId, runId, "The capability is no longer on the map.");
      return;
    }
    this.step(projectId, runId, `The panel is breaking down ${found.d.name} › ${found.c.name}`);
    const vision = visionForScan(this.studio.deps.project(projectId));
    const result = await this.breakdown(projectId, runId, log, doc, found.d.name, found.c, vision);
    if (!result) {
      this.fail(projectId, runId, "The panel couldn't break it down. Try again.");
      return;
    }
    this.patch(projectId, runId, { progress: { done: 1, total: 1 } });
    this.settle(projectId, runId, doc, replaceCap(doc.domains, result.cap), {
      merges: new Map(),
      conflicts: [],
      turns: () => result.turns,
      summary: "",
      failed: 0,
      // A capability with nothing under it yet takes the breakdown straight away.
      direct: found.c.epics.length === 0,
    });
  }

  /** Debate one capability's breakdown; its epics in place, or null when the panel failed. */
  private async breakdown(
    projectId: string,
    runId: string,
    log: DebateLog,
    doc: StudioDoc,
    domain: string,
    cap: StudioCapability,
    vision: ReturnType<typeof visionForScan>,
  ): Promise<{ cap: StudioCapability; turns: string[] } | null> {
    const brief = breakdownBrief(doc, domain, cap, vision);
    const result = await debate(this.studio, log, {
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
    });
    if ("error" in result) return null;
    const epics = breakdownEpics(cap, result.answer).map((e) =>
      e.decision ? e : { ...e, decision: result.decision },
    );
    return {
      cap: { ...cap, epics, decision: cap.decision ?? result.decision },
      turns: result.turns,
    };
  }

  /** End the run: fill an empty map directly, or turn the proposal into changes to review. */
  private settle(
    projectId: string,
    runId: string,
    doc: StudioDoc,
    proposed: StudioDomain[],
    ctx: {
      merges: Map<string, string[]>;
      conflicts: MapAnswer["conflicts"];
      turns: (id: string) => string[];
      summary: string;
      failed: number;
      direct?: boolean;
    },
  ) {
    const empty = doc.domains.length === 0;
    const direct = empty || ctx.direct === true;
    const changes = direct
      ? []
      : diffMap(doc.domains, proposed, {
          runId,
          merges: ctx.merges,
          conflicts: ctx.conflicts,
          turns: ctx.turns,
        });
    const failedLine =
      ctx.failed > 0
        ? ` ${ctx.failed} capabilit${ctx.failed === 1 ? "y" : "ies"} couldn't be broken down; use Break down on ${ctx.failed === 1 ? "it" : "them"}.`
        : "";
    this.studio.update(projectId, (d) => {
      const run = d.scans.find((s) => s.id === runId);
      if (run?.status !== "running") return d;
      const domains = direct ? proposed : d.domains;
      const summary = direct
        ? `${ctx.summary || "The map is in."}${failedLine}`
        : changes.length > 0
          ? `${changes.length} changes to review.${failedLine}`
          : `Nothing to change: the map already matches the evidence.${failedLine}`;
      const decidedChanges = d.changes.filter((c) => c.status !== "pending");
      return {
        ...d,
        domains,
        evidence: direct ? tagEvidence(d.evidence, domains) : d.evidence,
        changes: [
          ...changes,
          ...d.changes.filter((c) => c.status === "pending"),
          ...decidedChanges.slice(0, STUDIO_DECIDED_CHANGES_KEPT),
        ],
        scans: d.scans.map((s) =>
          s.id === runId
            ? {
                ...s,
                status: "done" as const,
                step: null,
                summary,
                changes: changes.length,
                counts: countBacklog(domains),
                finishedAt: this.at(),
              }
            : s,
        ),
      };
    });
  }

  /** Where a run's debate turns and usage go. */
  private log(projectId: string, runId: string): DebateLog {
    return {
      turn: (turn: StudioDebateTurn) =>
        this.edit(projectId, runId, (s) => {
          const at = s.debate.findIndex((t) => t.id === turn.id);
          const debate =
            at < 0
              ? [...s.debate, turn].slice(-STUDIO_DEBATE_TURNS_KEPT)
              : s.debate.map((t, i) => (i === at ? turn : t));
          return { ...s, debate };
        }),
      usage: (u: StudioUsage) =>
        this.edit(projectId, runId, (s) => ({ ...s, usage: addStudioUsage(s.usage, u) })),
    };
  }

  private edit(projectId: string, runId: string, change: (s: StudioScan) => StudioScan) {
    this.studio.update(projectId, (d) => {
      const run = d.scans.find((s) => s.id === runId);
      if (run?.status !== "running") return d;
      return { ...d, scans: d.scans.map((s) => (s.id === runId ? change(s) : s)) };
    });
  }

  private patch(projectId: string, runId: string, fields: Partial<StudioScan>) {
    this.edit(projectId, runId, (s) => ({ ...s, ...fields }));
  }

  private step(projectId: string, runId: string, step: string) {
    this.patch(projectId, runId, { step });
  }

  private fail(projectId: string, runId: string, error: string) {
    this.patch(projectId, runId, { status: "failed", error, step: null, finishedAt: this.at() });
  }

  private at(): string {
    return this.studio.now().toISOString();
  }
}

function findCap(domains: StudioDomain[], id: string) {
  for (const d of domains) {
    const c = d.capabilities.find((x) => x.id === id);
    if (c) return { d, c };
  }
  return null;
}

function replaceCap(domains: StudioDomain[], cap: StudioCapability): StudioDomain[] {
  return domains.map((d) => ({
    ...d,
    capabilities: d.capabilities.map((c) => (c.id === cap.id ? cap : c)),
  }));
}
