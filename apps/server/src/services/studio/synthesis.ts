import { randomUUID } from "node:crypto";
import {
  parityGate,
  STUDIO_NO_USAGE,
  STUDIO_SCANS_KEPT,
  type StudioArea,
  type StudioChange,
  type StudioDoc,
  type StudioDomain,
  type StudioScan,
  type StudioView,
} from "@codefactory/contracts";
import { conflict, notFound } from "../errors";
import { areaInventory, scopeDoc } from "./area-scope";
import { blankChange, mergesOf, proposeMap } from "./changes";
import { codeStatus } from "./codebase";
import { codeClaims, dropInBacklog } from "./coverage";
import { deadEnds } from "./dead-ends";
import { type DebateLog, debate } from "./debate";
import { inFocusChanges } from "./focus-filter";
import { inUnit } from "./job-dials";
import { readInventory } from "./legacy-files";
import { eachDialed } from "./parity-pace";
import { parityWork } from "./parity-work";
import { openStories, withoutPlanned } from "./planned-already";
import { type BrokenRequest, brokenRequests } from "./requests";
import { seedMap } from "./seed-map";
import { withoutRepeatedStories } from "./story-repeats";
import { breakDown, plannedApart } from "./synth-breakdown";
import { checkCode, mostValuable } from "./synth-check";
import { bringUpToDate } from "./synth-fresh";
import {
  describeMap,
  evidenceLines,
  gapEvidence,
  MapAnswer,
  mapBrief,
  mapNow,
  SYNTH_SYSTEM,
} from "./synth-prompts";
import { StudioRunRecord } from "./synth-run";
import {
  buildChanges,
  fillsDirectly,
  findCap,
  replaceCap,
  type SettleContext,
  settleRun,
  withoutUnsure,
} from "./synth-settle";
import { coverGaps } from "./uncovered";
import { gateValue, goalGapsOf } from "./value-gate";
import { visionForScan } from "./vision";

/** How many of the latest runs keep their whole debate and checkpoint. */
const RUNS_WITH_DETAIL = 5;
/** Capabilities broken down at the same time. */

/**
 * A synthesis: the one step that changes the map. It reads new and changed sources into evidence,
 * has the specialist panel debate the map over all the evidence and the code, then debates the
 * breakdown of each capability that is partly built or missing into epics and stories. On an empty
 * map the result goes straight in; after that it becomes one set of changes for the person to
 * accept or reject, so ten sources never mean ten reworks. "Break down" runs the second part for
 * one capability.
 */
export class StudioSynthesis extends StudioRunRecord {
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
    areaId: string | null = null,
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
    const area = was ? was.areaId : areaId;
    // With an old app, the whole product waits for Parity to be matched and compared.
    if (!capabilityId && !resume && !area) {
      const gate = parityGate(doc, readInventory(this.studio.deps.project(projectId).path), true);
      if (gate) throw conflict("Finish Gap analysis first", "studio_parity_first");
    }
    if (!area && this.studio.anyRunning(projectId, "area:")) {
      throw conflict("Studio is reading an area's code; wait for it", "studio_scan_running");
    }
    // With existing code, synthesis works from the current-state map: it is made once, first. An
    // area's run comes with its own code read.
    const code = codeStatus(this.studio.deps.project(projectId).path);
    const mapped = doc.codebase?.status === "done" && doc.codebase.scope === "whole";
    if (!capabilityId && !resume && !area && code.real && !mapped) {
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
            ? `Finding the gaps in ${focus}`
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
      areaId: area,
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
    const area = this.area(projectId, runId);
    let requests: Promise<BrokenRequest[]> | null = null;
    if (!cp) {
      if (!area) await bringUpToDate(this.studio, projectId, (s) => this.step(projectId, runId, s));
      const read = await this.studio.evidence.refresh(projectId, log.usage, (s) =>
        this.step(projectId, runId, s),
      );
      this.patch(projectId, runId, { read });
      // What the code does goes on the map as it is; the panel looks only for what is missing.
      let doc = this.studio.update(projectId, (d) => ({ ...d, domains: seedMap(d) }));
      if (doc.evidence.length === 0 && doc.domains.length === 0) {
        this.fail(
          projectId,
          runId,
          "There's no evidence to synthesize yet: add a source, or check that the code could be read.",
        );
        return;
      }
      // "Built" is settled against the vision first, so the panel sees what falls short as a gap.
      this.step(projectId, runId, "Checking what is built against the vision");
      const inScope = scopeDoc(doc, area, this.inventory(projectId)).domains;
      await this.studio.built.settle(projectId, {
        only: new Set(inScope.flatMap((d) => d.capabilities.map((c) => c.id))),
        onUsage: log.usage,
        running: () => this.stillRunning(projectId, runId),
      });
      if (!this.stillRunning(projectId, runId)) return;
      doc = this.studio.doc(projectId);
      const seen = scopeDoc(doc, area, this.inventory(projectId));
      // Beside the panel, as it needs nothing from it; asked again on a resume, from saved answers.
      requests = this.requests(projectId, area, log);
      const vision = visionForScan(this.studio.deps.project(projectId));
      this.step(projectId, runId, "The panel is working out what is missing");
      const greenfield = !codeStatus(this.studio.deps.project(projectId).path).real;
      const mapped = await debate(this.studio, log, {
        projectId,
        runId,
        about: focus ? `The map: ${focus}` : "The map",
        capabilityId: null,
        job: "studio.map",
        system: SYNTH_SYSTEM,
        brief: mapBrief(seen, vision, focus, greenfield, area),
        material: `## The map now\n${mapNow(seen)}\n\n## Evidence\n${evidenceLines(seen, gapEvidence(seen))}`,
        schema: MapAnswer,
        describe: describeMap,
      });
      if ("error" in mapped) {
        this.fail(projectId, runId, `The panel couldn't settle the map: ${mapped.error}`);
        return;
      }
      // Who the product is for, as the panel read it: the breakdowns judge for these users.
      this.patch(projectId, runId, { users: mapped.answer.users });
      const answered = mapped.answer.domains.flatMap((x) => x.capabilities);
      const settled = new Set([
        ...answered.map((y) => y.name),
        ...answered.flatMap((y) => (y.id ? (findCap(doc.domains, y.id)?.c.name ?? []) : [])),
      ]);
      const proposed = proposeMap(doc.domains, mapped.answer, focus.length > 0).map((d) => ({
        ...d,
        capabilities: d.capabilities.map((c) => ({
          // The verdict on the whole map stays with the debate; repeated on each capability it
          // would say nothing about that one.
          ...c,
          // With no existing code, everything is still to build.
          ...(greenfield ? { state: "missing" as const } : {}),
        })),
      }));
      // Every gap the panel named is checked against the code, then the confirmed ones broken down.
      // With no existing code there is nothing to check.
      const checks = greenfield
        ? []
        : proposed.flatMap((d) =>
            d.capabilities
              .filter((c) => settled.has(c.name) && c.state !== "built")
              .map((c) => c.id),
          );
      cp = {
        proposed,
        checks,
        checked: [],
        planned: greenfield,
        unsure: [],
        targets: greenfield ? mostValuable(proposed.flatMap((d) => d.capabilities)) : [],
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
    // As many capabilities broken down at once as Plan's widget says.
    const dialed = this.studio.dials.start(projectId, "plan");
    try {
      await eachDialed(
        todo,
        dialed.lanes,
        (id) =>
          inUnit(`plan:${id}`, async () => {
            if (!this.stillRunning(projectId, runId)) return;
            const current = this.checkpoint(projectId, runId);
            if (!current) return;
            const found = findCap(current.proposed, id);
            if (!found) return;
            this.step(
              projectId,
              runId,
              `The panel is breaking down ${found.d.name} › ${found.c.name}`,
            );
            const withMap = { ...this.studio.doc(projectId), domains: current.proposed };
            const result = await breakDown(
              this.studio,
              projectId,
              runId,
              log,
              withMap,
              found.d.name,
              found.c,
              vision,
              plannedApart(current, id),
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
          }),
        dialed.listen,
      );
    } finally {
      dialed.end();
    }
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
    const { proposed, unconfirmed, unsure } = withoutUnsure(doc, final);
    if (!fillsDirectly(doc, ctx)) {
      // Only what adds value to the product reaches Review.
      this.step(projectId, runId, "Checking that each change adds something to the product");
      const settled = buildChanges(doc, proposed, runId, ctx);
      // Every other gap the code or the old app shows: covered by that work, or work of its own.
      const inventory = this.inventory(projectId);
      const seen = scopeDoc(doc, area, inventory);
      const onMap = new Set(doc.domains.flatMap((d) => d.capabilities.map((c) => c.id)));
      const mine = new Set(seen.domains.flatMap((d) => d.capabilities.map((c) => c.id)));
      const inArea = proposed
        .map((d) => ({
          ...d,
          capabilities: d.capabilities.filter(
            (c) => (mine.has(c.id) || !onMap.has(c.id)) && !unsure.has(c.id),
          ),
        }))
        .filter((d) => d.capabilities.length > 0);
      if (area) ctx.replaces = mine;
      const rest =
        focus && !area
          ? { changes: [], leftOut: [] }
          : await coverGaps(
              this.studio,
              projectId,
              runId,
              seen,
              inArea,
              settled,
              log.usage,
              await (requests ?? this.requests(projectId, area, log)),
            );
      if (!this.stillRunning(projectId, runId)) return;
      // What the comparison with the old app found, as few pieces of work as really differ.
      const older = await parityWork(
        this.studio,
        projectId,
        runId,
        seen,
        area ? areaInventory(area, inventory) : inventory,
        {
          base: (op, domain, title) => blankChange(runId, op, domain, title),
          newArea: area?.name ?? "From the old app",
          others: [...settled, ...rest.changes].filter((c) => c.epic || c.story),
          onUsage: log.usage,
        },
      );
      if (!this.stillRunning(projectId, runId)) return;
      const worked = new Set(rest.changes.map((c) => c.capabilityId));
      const built = [
        ...settled.filter((c) => c.op !== "add-capability" || !worked.has(c.capabilityId)),
        ...rest.changes,
        ...older.changes,
      ];
      // Work the backlog already holds never comes back; the gate then drops what the code does.
      // Nothing is planned for a capability outside the project's focus.
      const all = dropInBacklog(doc, inFocusChanges(doc, built));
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
        goalGapsOf(proposed, unsure, vision?.goals ?? []),
      );
      if (!this.stillRunning(projectId, runId)) return;
      // The breakdowns ran side by side, so a story can still be planned in two of them.
      const once = await withoutRepeatedStories(this.studio, projectId, gated.changes, log.usage);
      if (!this.stillRunning(projectId, runId)) return;
      // And the backlog may plan it already, in other words than `dropInBacklog` could match.
      const open = openStories(doc, this.studio.handoffWork.progress(projectId, doc));
      const unplanned = await withoutPlanned(this.studio, projectId, open, once.changes, log.usage);
      if (!this.stillRunning(projectId, runId)) return;
      ctx.prebuilt = [...unplanned.changes, ...all.changes.filter(fromParity)];
      ctx.leftOut = [
        ...unconfirmed,
        ...rest.leftOut,
        ...older.leftOut,
        ...fresh.leftOut,
        ...gated.leftOut,
        ...once.leftOut,
        ...unplanned.leftOut,
      ];
      const asks = (c: { op: string }) => c.op === "dispute" || c.op === "conflict";
      ctx.funnel = {
        proposed: built.filter((c) => !asks(c)).length,
        kept: (ctx.prebuilt ?? []).filter((c) => !asks(c)).length,
      };
    }
    this.settle(projectId, runId, this.studio.doc(projectId), proposed, ctx);
  }

  private requests(
    projectId: string,
    area: StudioArea | null,
    log: DebateLog,
  ): Promise<BrokenRequest[]> {
    const doc = this.studio.doc(projectId);
    return Promise.all(
      [brokenRequests, deadEnds].map((find) =>
        find(this.studio, projectId, doc, log.usage, area?.code).catch(() => []),
      ),
    ).then((found) => found.flat());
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
    const result = await breakDown(
      this.studio,
      projectId,
      runId,
      log,
      doc,
      found.d.name,
      found.c,
      vision,
    );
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
      // Like every synthesis, a breakdown only proposes: its epics wait in Review.
      direct: false,
    });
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
}
