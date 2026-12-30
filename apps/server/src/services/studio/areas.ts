import { relative, sep } from "node:path";
import {
  parityGate,
  type StudioArea,
  type StudioAreaWork,
  type StudioDoc,
  type StudioOutline,
  type StudioView,
  type UpdateStudioAreaRequest,
} from "@codefactory/contracts";
import { badRequest, conflict, notFound } from "../errors";
import { findAreas } from "./area-find";
import { areaCapabilities } from "./area-scope";
import { legacyRoot, readInventory } from "./legacy-files";
import { takeMissing } from "./material";
import { outlineOf } from "./outline";
import { plainError } from "./repair";
import { seedMap } from "./seed-map";
import type { StudioService } from "./studio-service";

/**
 * One area at a time: find the areas of a product from a quick outline of its code (`outline.ts`),
 * then take one through: read its code on both sides (only what changed since it was last read),
 * compare the two, and find its gaps. The rest of the codebase is never read for it.
 */
export class StudioAreasWork {
  constructor(private readonly studio: StudioService) {}

  /** Outline both sides and find the areas in the background; 409 while it runs. */
  find(projectId: string): StudioView {
    if (this.studio.isRunning(projectId, "areas"))
      throw conflict("The areas are already being worked out", "studio_areas_running");
    this.outline(projectId, { status: "running", error: null, step: "Listing the code" });
    this.studio.runInBackground(projectId, "areas", async () => {
      try {
        const root = this.studio.deps.project(projectId).path;
        const doc = this.studio.doc(projectId);
        const source = this.studio.legacy.source(doc);
        let told = 0;
        const say = (what: string) => (done: number, of: number) => {
          if (Date.now() - told < 1_500 && done < of) return;
          told = Date.now();
          this.outline(projectId, {
            step: `Listing ${what}: ${done.toLocaleString("en")} of ${of.toLocaleString("en")} files`,
          });
        };
        const code = await outlineOf(root, say("the code"));
        const legacy = source
          ? await outlineOf(legacyRoot(root, source.path), say("the old app's code"))
          : { folders: [] };
        const sides = { apps: code.apps, code: code.folders, legacy: legacy.folders };
        this.outline(projectId, { ...sides, step: "Working out the areas" });
        const found = await findAreas(this.studio, projectId, sides);
        if (!found.ok) {
          this.outline(projectId, { status: "failed", step: null, error: found.error });
          return;
        }
        this.studio.update(projectId, (d) => ({ ...d, areas: found.areas }));
        this.outline(projectId, { status: "done", step: null });
      } catch (error) {
        this.outline(projectId, { status: "failed", step: null, error: plainError(error) });
      }
    });
    return this.studio.view(projectId);
  }

  /** The person's change to an area: its name or the folders it covers. */
  change(projectId: string, areaId: string, req: UpdateStudioAreaRequest): StudioView {
    const doc = this.studio.doc(projectId);
    this.area(doc, areaId);
    const listed = {
      code: new Set([
        ...(doc.outline?.apps ?? []),
        ...(doc.outline?.code ?? []).map((f) => f.path),
      ]),
      legacy: new Set((doc.outline?.legacy ?? []).map((f) => f.path)),
    };
    for (const side of ["code", "legacy"] as const)
      for (const f of req[side] ?? [])
        if (!listed[side].has(f)) throw badRequest(`No folder ${f}`, "studio_area_folder");
    this.studio.update(projectId, (d) => ({
      ...d,
      areas: d.areas.map((a) => (a.id === areaId ? { ...a, ...req, edited: true } : a)),
    }));
    return this.studio.view(projectId);
  }

  /** Read one area on both sides, compare them, and find its gaps; 409 while Studio is reading. */
  analyse(projectId: string, areaId: string): StudioView {
    const doc = this.studio.doc(projectId);
    const area = this.area(doc, areaId);
    if (area.code.length + area.legacy.length + area.live.length === 0)
      throw badRequest(`${area.name} has no folders yet`, "studio_area_empty");
    // With an old app, an area waits for its features to be matched; its run compares the area.
    if (parityGate(doc, readInventory(this.studio.deps.project(projectId).path), false))
      throw conflict("Finish matching in Gap analysis first", "studio_parity_first");
    for (const job of ["area:", "scan:", "codebase", "legacy:", "parity"])
      if (this.studio.anyRunning(projectId, job))
        throw conflict("Studio is still working on this project; wait for it", "studio_busy");
    const start: StudioAreaWork = {
      areaId,
      status: "reading",
      step: "Looking for what changed",
      error: null,
      runId: null,
      capabilityIds: [],
      files: 0,
      kept: 0,
      skipped: [],
      startedAt: this.at(),
      finishedAt: null,
    };
    this.studio.update(projectId, (d) => ({
      ...d,
      areaWork: [start, ...d.areaWork.filter((w) => w.areaId !== areaId)],
    }));
    this.studio.runInBackground(projectId, `area:${areaId}`, async () => {
      try {
        await this.run(projectId, area);
      } catch (error) {
        this.work(projectId, areaId, {
          status: "failed",
          step: null,
          error: error instanceof Error ? error.message : String(error),
          finishedAt: this.at(),
        });
      }
    });
    return this.studio.view(projectId);
  }

  private async run(projectId: string, area: StudioArea) {
    const since = Date.now();
    try {
      await this.runSteps(projectId, area);
    } finally {
      // Files gone from disk since they were listed were skipped; the area says which.
      const doc = this.studio.doc(projectId);
      const roots = [this.studio.deps.project(projectId).path];
      const legacy = this.studio.legacy.source(doc);
      if (legacy) roots.push(legacyRoot(roots[0] as string, legacy.path));
      const skipped = roots.flatMap((r) =>
        takeMissing(r, since).map((abs) => relative(r, abs).split(sep).join("/")),
      );
      if (skipped.length > 0) this.work(projectId, area.id, { skipped: skipped.slice(0, 500) });
    }
  }

  private async runSteps(projectId: string, area: StudioArea) {
    const step = (line: string) => this.work(projectId, area.id, { step: line });
    const read = await this.studio.codebase.readArea(projectId, area, step);
    this.work(projectId, area.id, { files: read.files, kept: read.kept });
    // What this area's code does goes on the map, so the old app is matched to it.
    this.studio.update(projectId, (d) => ({ ...d, domains: seedMap(d) }));
    const root = this.studio.deps.project(projectId).path;
    const mine = () => areaCapabilities(this.studio.doc(projectId), area, readInventory(root));
    if (this.studio.legacy.source(this.studio.doc(projectId)) && area.legacy.length > 0) {
      const old = await this.studio.legacy.readArea(projectId, area, step);
      this.work(projectId, area.id, { files: read.files + old.files, kept: read.kept + old.kept });
      step("Comparing the old app with the new one");
      await this.studio.parity.compare(projectId, mine());
    }
    this.work(projectId, area.id, { capabilityIds: [...mine()] });
    if (area.live.length > 0) step("Checking what people do today against the code");
    await this.studio.currentApp.recheck(projectId, read.changed, area.live);
    const view = this.studio.synthesis.run(projectId, area.name, null, null, area.id);
    this.work(projectId, area.id, {
      status: "analysing",
      step: null,
      runId: view.doc.scans[0]?.id ?? null,
    });
  }

  private area(doc: StudioDoc, areaId: string): StudioArea {
    const area = doc.areas.find((a) => a.id === areaId);
    if (!area) throw notFound(`No area ${areaId}`, "studio_area_not_found");
    return area;
  }

  private outline(projectId: string, fields: Partial<StudioOutline>) {
    this.studio.update(projectId, (d) => ({
      ...d,
      outline: {
        status: "running",
        step: null,
        error: null,
        apps: [],
        code: [],
        legacy: [],
        ...d.outline,
        ...fields,
        at: this.at(),
      },
    }));
  }

  private work(projectId: string, areaId: string, fields: Partial<StudioAreaWork>) {
    this.studio.update(projectId, (d) => ({
      ...d,
      areaWork: d.areaWork.map((w) => (w.areaId === areaId ? { ...w, ...fields } : w)),
    }));
  }

  private at(): string {
    return this.studio.now().toISOString();
  }
}

/** Area work follows its gap run to its end; work a stopped server left reads as failed. */
export function settleAreas(
  doc: StudioDoc,
  running: (job: string) => boolean,
  why: string,
): StudioDoc {
  let next = doc;
  if (doc.outline?.status === "running" && !running("areas"))
    next = { ...next, outline: { ...doc.outline, status: "failed", step: null, error: why } };
  const settle = (w: StudioAreaWork): StudioAreaWork => {
    if (w.status === "reading" && !running(`area:${w.areaId}`))
      return { ...w, status: "failed", step: null, error: why };
    if (w.status !== "analysing" || running(`area:${w.areaId}`)) return w;
    const run = doc.scans.find((s) => s.id === w.runId);
    // A resumed run carries on for the same area under an id of its own.
    const last = doc.scans.find((s) => s.areaId === w.areaId) ?? run;
    if (last?.status === "running") return w.runId === last.id ? w : { ...w, runId: last.id };
    return last?.status === "done"
      ? { ...w, status: "done", finishedAt: last.finishedAt, runId: last.id }
      : { ...w, status: "failed", error: last?.error ?? why, finishedAt: last?.finishedAt ?? null };
  };
  const areaWork = next.areaWork.map(settle);
  return areaWork.some((w, i) => w !== next.areaWork[i]) ? { ...next, areaWork } : next;
}
