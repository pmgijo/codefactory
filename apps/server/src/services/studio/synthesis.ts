import { randomUUID } from "node:crypto";
import {
  addStudioUsage,
  STUDIO_DEBATE_TURNS_KEPT,
  STUDIO_NO_USAGE,
  STUDIO_SCANS_KEPT,
  type StudioCapability,
  type StudioChange,
  type StudioDebateTurn,
  type StudioDispute,
  type StudioDoc,
  type StudioDomain,
  type StudioScan,
  type StudioUsage,
  type StudioView,
} from "@codefactory/contracts";
import { conflict, notFound } from "../errors";
import { eachLimited } from "./ask";
import { blankChange, breakdownEpics, mergesOf, proposeMap } from "./changes";
import { searchCode, searchTerms, unitsOf } from "./code-index";
import { codeStatus } from "./codebase";
import { codeClaims, dropInBacklog } from "./coverage";
import { type DebateLog, debate } from "./debate";
import { readInventory } from "./legacy-files";
import { parityChanges } from "./parity-changes";
import type { StudioService } from "./studio-service";
import { checkCode, type RunHandle } from "./synth-check";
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
import {
  buildChanges,
  fillsDirectly,
  findCap,
  replaceCap,
  type SettleContext,
  settleRun,
} from "./synth-settle";
import { gateValue } from "./value-gate";
import { visionForScan } from "./vision";

/** How many of the latest runs keep their whole debate and checkpoint. */
const RUNS_WITH_DETAIL = 5;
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

  /** True while a run's background job is going. */
  private active(projectId: string): boolean {
    return this.studio.anyRunning(projectId, "scan:");
  }

  /**
   * Start a synthesis (or one capability's breakdown), or resume a run that stopped from the last
   * step it finished; 409 `studio_scan_running` while one runs.
   */
  run(
    projectId: string,
    focus: string,
    capabilityId: string | null,
    resume: string | null = null,
  ): StudioView {
    if (this.active(projectId)) {
      throw conflict("A synthesis is already running", "studio_scan_running");
    }
    const doc = this.studio.doc(projectId);
    // Resuming starts a new run from the stopped run's checkpoint and debate, so the stopped run's
    // own job, if it is still finishing a call, can never write into it.
    const was = resume ? doc.scans.find((s) => s.id === resume) : null;
    if (resume && was?.status !== "failed") {
      throw notFound("No stopped run to resume", "studio_scan_not_found");
    }
    // With existing code, synthesis works from the current-state map: it is made once, first.
    const code = codeStatus(this.studio.deps.project(projectId).path);
    if (!capabilityId && !resume && code.real && doc.codebase?.status !== "done") {
      throw conflict(
        "Map the current state of the code first, so synthesis knows what is already built",
        "studio_codebase_needed",
      );
    }
    const cap = capabilityId ? findCap(doc.domains, capabilityId) : null;
    if (capabilityId && !cap) {
      throw notFound(`No capability ${capabilityId}`, "studio_capability_not_found");
    }
    const run: StudioScan = {
      id: randomUUID(),
      status: "running",
      startedAt: this.at(),
      finishedAt: null,
      read: was?.read ?? [],
      summary: was
        ? `Resumed: ${was.summary || "synthesis"}`
        : cap
          ? `Breaking down ${cap.c.name}`
          : focus
            ? `Synthesizing ${focus}`
            : "",
      error: null,
      step: was?.checkpoint
        ? "Carrying on from the last step it finished"
        : "Reading new and changed sources into evidence",
      stepAt: this.at(),
      counts: null,
      progress: was?.progress ?? null,
      debate: was?.debate ?? [],
      // Until the map debate names them: the users an earlier run read, for a lone breakdown.
      users: was?.users ?? doc.scans.find((s) => s.users?.length)?.users ?? null,
      leftOut: [],
      funnel: null,
      usage: STUDIO_NO_USAGE,
      changes: 0,
      focus: was ? was.focus : cap ? cap.c.name : focus,
      checkpoint: was?.checkpoint ?? null,
    };
    this.studio.update(projectId, (d) => ({
      ...d,
      // The latest runs keep their debate and checkpoint; older ones keep only their outcome.
      scans: [run, ...d.scans]
        .slice(0, STUDIO_SCANS_KEPT)
        .map((s, i) => (i < RUNS_WITH_DETAIL ? s : { ...s, debate: [], checkpoint: null })),
    }));
    this.start(projectId, run.id, run.focus, cap ? cap.c.id : null);
    return this.studio.view(projectId);
  }

  /** Stop a running run; what it finished is kept, so it can be resumed. */
  cancel(projectId: string, runId: string): StudioView {
    const doc = this.studio.doc(projectId);
    if (!doc.scans.some((s) => s.id === runId && s.status === "running")) {
      throw notFound("No running run", "studio_scan_not_found");
    }
    this.fail(projectId, runId, "Cancelled. Resume carries on from the last step it finished.");
    this.studio.cancelJob(projectId, `scan:${runId}`);
    return this.studio.view(projectId);
  }

  private start(projectId: string, runId: string, focus: string, capabilityId: string | null) {
    this.studio.runInBackground(projectId, `scan:${runId}`, async () => {
      try {
        if (capabilityId) await this.breakDownOne(projectId, runId, capabilityId);
        else await this.synthesize(projectId, runId, focus);
      } catch (error) {
        this.fail(projectId, runId, String(error));
      }
    });
  }

  private async synthesize(projectId: string, runId: string, focus: string): Promise<void> {
    const log = this.log(projectId, runId);
    let cp = this.checkpoint(projectId, runId);
    if (!cp) {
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
      const greenfield = !codeStatus(this.studio.deps.project(projectId).path).real;
      const mapped = await debate(this.studio, log, {
        projectId,
        runId,
        about: focus ? `The map: ${focus}` : "The map",
        capabilityId: null,
        job: "studio.map",
        system: SYNTH_SYSTEM,
        brief: mapBrief(doc, vision, focus, greenfield),
        material: `## Evidence\n${evidenceLines(doc, doc.evidence)}`,
        schema: MapAnswer,
        describe: describeMap,
      });
      if ("error" in mapped) {
        this.fail(projectId, runId, `The panel couldn't settle the map: ${mapped.error}`);
        return;
      }
      // Who the product is for, as the panel read it: the breakdowns judge for these users.
      this.patch(projectId, runId, { users: mapped.answer.users });
      const settled = new Set(
        mapped.answer.domains.flatMap((x) => x.capabilities.map((y) => y.name)),
      );
      const proposed = proposeMap(doc.domains, mapped.answer, focus.length > 0).map((d) => ({
        ...d,
        capabilities: d.capabilities.map((c) => ({
          ...(settled.has(c.name) ? { ...c, decision: c.decision ?? mapped.decision } : c),
          // With no existing code, everything is still to build.
          ...(greenfield ? { state: "missing" as const } : {}),
        })),
      }));
      // Every capability the map settled is checked against the code, then the gaps broken down.
      // With no existing code there is nothing to check.
      const checks = greenfield
        ? []
        : proposed.flatMap((d) =>
            d.capabilities.filter((c) => !focus || settled.has(c.name)).map((c) => c.id),
          );
      cp = {
        proposed,
        checks,
        checked: [],
        planned: false,
        targets: [],
        done: [],
        turns: { map: mapped.turns },
        merges: Object.fromEntries(mergesOf(doc.domains, mapped.answer, proposed)),
        conflicts: mapped.answer.conflicts,
        summary: mapped.answer.summary,
        disputes: mapped.disputes.map((x) => ({
          ...x,
          about: "The map",
          capabilityId: null,
          turns: mapped.turns,
        })),
      };
      this.patch(projectId, runId, { checkpoint: cp });
    }
    if (!cp.planned) cp = await checkCode(this.studio, this.handle(projectId, runId), log, cp);
    if (!cp) return;
    const plan = cp;

    const vision = visionForScan(this.studio.deps.project(projectId));
    const todo = plan.targets.filter((id) => !plan.done.includes(id));
    let done = plan.done.length;
    let failed = 0;
    const total = plan.targets.length;
    this.patch(projectId, runId, { progress: { done, total } });
    await eachLimited(todo, BREAKDOWN_LANES, async (id) => {
      if (!this.stillRunning(projectId, runId)) return;
      const current = this.checkpoint(projectId, runId);
      if (!current) return;
      const found = findCap(current.proposed, id);
      if (!found) return;
      this.step(projectId, runId, `The panel is breaking down ${found.d.name} › ${found.c.name}`);
      const withMap = { ...this.studio.doc(projectId), domains: current.proposed };
      const result = await this.breakdown(
        projectId,
        runId,
        log,
        withMap,
        found.d.name,
        found.c,
        vision,
      );
      if (!result) {
        failed++;
        return;
      }
      done++;
      // Each finished breakdown is kept at once, so a stop never loses it.
      this.edit(projectId, runId, (s) =>
        s.checkpoint
          ? {
              ...s,
              progress: { done, total },
              checkpoint: {
                ...s.checkpoint,
                proposed: replaceCap(s.checkpoint.proposed, result.cap),
                done: [...s.checkpoint.done, id],
                turns: { ...s.checkpoint.turns, [id]: result.turns },
                disputes: [
                  ...s.checkpoint.disputes,
                  ...result.disputes.map((x) => ({
                    ...x,
                    about: found.c.name,
                    capabilityId: id,
                    turns: result.turns,
                  })),
                ],
              },
            }
          : s,
      );
    });
    const final = this.checkpoint(projectId, runId);
    if (!final) return;
    const mapTurns = final.turns.map ?? [];
    const ctx: SettleContext = {
      merges: new Map(Object.entries(final.merges)),
      conflicts: final.conflicts,
      // The capability's own debate first, so the cap on linked turns never drops it for the map's.
      turns: (id) => [...(final.turns[id] ?? []), ...mapTurns],
      summary: final.summary,
      failed,
      disputes: final.disputes,
      replacesAll: !focus,
    };
    const doc = this.studio.doc(projectId);
    if (!fillsDirectly(doc, ctx)) {
      // Only what adds value to the product reaches Review.
      this.step(projectId, runId, "Checking that each change adds something to the product");
      const built = [
        ...buildChanges(doc, final.proposed, runId, ctx),
        // What the parity check with the legacy app found: bugs, work to carry over.
        ...parityChanges(
          doc,
          readInventory(this.studio.deps.project(projectId).path),
          runId,
          (op, domain, title) => blankChange(runId, op, domain, title),
        ),
      ];
      // Work the backlog already holds never comes back; the gate then drops what the code does.
      const all = dropInBacklog(doc, built);
      // The parity check compared the code side by side already, so its results skip the gate.
      const fromParity = (c: StudioChange) =>
        c.op === "add-bug" ||
        c.epic?.source.label === "Parity check" ||
        (c.capabilityId ?? "").startsWith("legacy-");
      const fresh = { ...all, changes: all.changes.filter((c) => !fromParity(c)) };
      const evidenceOf = new Map(
        final.proposed.flatMap((d) => d.capabilities.map((c) => [c.id, c.evidence])),
      );
      const gated = await gateValue(
        this.studio,
        projectId,
        fresh.changes,
        doc.scans.find((s) => s.id === runId)?.users ?? [],
        log.usage,
        (id) => codeClaims(doc, (id && evidenceOf.get(id)) || []),
      );
      if (!this.stillRunning(projectId, runId)) return;
      ctx.prebuilt = [...gated.changes, ...all.changes.filter(fromParity)];
      ctx.leftOut = [...fresh.leftOut, ...gated.leftOut];
      const asks = (c: { op: string }) => c.op === "dispute" || c.op === "conflict";
      ctx.funnel = {
        proposed: built.filter((c) => !asks(c)).length,
        kept: (ctx.prebuilt ?? []).filter((c) => !asks(c)).length,
      };
    }
    this.settle(projectId, runId, this.studio.doc(projectId), final.proposed, ctx);
  }

  /** What the code check needs of a run: its steps, edits and checkpoint. */
  private handle(projectId: string, runId: string): RunHandle {
    return {
      projectId,
      runId,
      edit: (change) => this.edit(projectId, runId, change),
      step: (line) => this.step(projectId, runId, line),
      stillRunning: () => this.stillRunning(projectId, runId),
      checkpoint: () => this.checkpoint(projectId, runId),
    };
  }

  private stillRunning(projectId: string, runId: string): boolean {
    return this.studio.doc(projectId).scans.some((s) => s.id === runId && s.status === "running");
  }

  private checkpoint(projectId: string, runId: string) {
    return this.studio.doc(projectId).scans.find((s) => s.id === runId)?.checkpoint ?? null;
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
      disputes: result.disputes.map((x) => ({
        ...x,
        about: found.c.name,
        capabilityId: found.c.id,
        turns: result.turns,
      })),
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
  ): Promise<{ cap: StudioCapability; turns: string[]; disputes: StudioDispute[] } | null> {
    // The breakdown reads the same code the check found, so the codebase specialist can cite it.
    const root = this.studio.deps.project(projectId).path;
    const units = unitsOf(doc.appProfiles.filter((p) => p.status === "done"));
    const mine = doc.evidence.filter(
      (e) => e.capabilityId === cap.id || cap.evidence.includes(e.id),
    );
    const code = searchCode(root, units, searchTerms(cap, mine));
    const brief = breakdownBrief(doc, domain, cap, vision, code);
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
      users: doc.scans.find((s) => s.id === runId)?.users ?? [],
    });
    if ("error" in result) return null;
    const epics = breakdownEpics(cap, result.answer).map((e) =>
      e.decision ? e : { ...e, decision: result.decision },
    );
    return {
      cap: { ...cap, epics, decision: cap.decision ?? result.decision },
      turns: result.turns,
      disputes: result.disputes,
    };
  }

  /** End the run: fill an empty map directly, or turn the proposal into changes to review. */
  private settle(
    projectId: string,
    runId: string,
    doc: StudioDoc,
    proposed: StudioDomain[],
    ctx: SettleContext,
  ) {
    settleRun(this.studio, projectId, runId, doc, proposed, ctx);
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
    this.patch(projectId, runId, { step, stepAt: this.at() });
  }

  private fail(projectId: string, runId: string, error: string) {
    this.patch(projectId, runId, { status: "failed", error, step: null, finishedAt: this.at() });
  }

  private at(): string {
    return this.studio.now().toISOString();
  }
}
