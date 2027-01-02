import { extname } from "node:path";
import {
  addStudioUsage,
  STUDIO_NO_USAGE,
  StudioAppProfile,
  type StudioArea,
  type StudioCodebase,
  type StudioCodeItem,
  type StudioDoc,
  type StudioUsage,
  type StudioView,
} from "@codefactory/contracts";
import { conflict } from "../errors";
import { fileOf } from "./area-scope";
import { keepDecisions, reconcileAsIs } from "./capability-reconcile";
import { readUnit } from "./code-read";
import { evidenceOf, mergeAreas, rollUp } from "./code-rollup";
import { byPath, filesUnder, inFolders, readable } from "./folders";
import { inUnit } from "./job-dials";
import { CODE_EXT } from "./legacy-files";
import { readText, walk } from "./material";
import { eachDialed } from "./parity-pace";
import { type Part, partsToRead, productFiles } from "./reading-parts";
import { plainError } from "./repair";
import type { StudioService } from "./studio-service";
import { detectUnits } from "./units";

/**
 * The codebase step: the repository's current state, read once and kept. Each part (an app or
 * package of a monorepo, a module, or the folders an area needs; `reading-parts.ts`) is read
 * whole, in pieces (`code-read.ts`), into what it already does and what is unfinished, with
 * file:line references. A roll-up (`code-rollup.ts`) then turns them into a map of what is built.
 * Reading again redoes only the parts whose files changed, and in them only the pieces that did;
 * an area reads only its own code. A repository with no real code yet skips it.
 */

/** Below this, the repository is a shell (a starter or an empty project): there's nothing to map. */
const REAL_CODE_FILES = 15;
const REAL_CODE_LINES = 600;
/** Files that don't count as code when judging whether there is any. */
const NOT_CODE = new Set([
  ".json",
  ".yaml",
  ".yml",
  ".md",
  ".txt",
  ".xml",
  ".properties",
  ".config",
]);

/** Whether the repository has real code, from a cheap count of its source files and lines. */
export function codeStatus(root: string): { sourceFiles: number; lines: number; real: boolean } {
  const hit = statusCache.get(root);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  let sourceFiles = 0;
  let lines = 0;
  walk(root, 10, (file, entry) => {
    if (!entry.isFile()) return true;
    const ext = extname(file).toLowerCase();
    if (!CODE_EXT.has(ext) || NOT_CODE.has(ext)) return true;
    sourceFiles++;
    if (lines < REAL_CODE_LINES) lines += readText(file, 50_000).split("\n").length;
    return sourceFiles < 2_000;
  });
  const value = {
    sourceFiles,
    lines,
    real: sourceFiles >= REAL_CODE_FILES || lines >= REAL_CODE_LINES,
  };
  // A repository with real code is counted again a minute later; a shell is cheap to count, so it
  // is counted every time and code added to it shows at once.
  if (value.real) statusCache.set(root, { at: Date.now(), value });
  return value;
}
const statusCache = new Map<string, { at: number; value: ReturnType<typeof codeStatus> }>();

/** What reading one side for an area came to. */
export interface AreaRead {
  files: number;
  /** Files whose saved reading still held. */
  kept: number;
  changed: string[];
}

export class StudioCodebaseWork {
  constructor(private readonly studio: StudioService) {}

  /** Map the codebase in the background (only what changed and what is new); 409 while it runs. */
  index(projectId: string): StudioView {
    if (
      this.studio.isRunning(projectId, "codebase") ||
      this.studio.anyRunning(projectId, "area:")
    ) {
      throw conflict("The codebase is already being mapped", "studio_codebase_running");
    }
    const at = this.at();
    this.studio.update(projectId, (d) => ({
      ...d,
      codebase: {
        status: "indexing",
        scope: d.codebase?.scope ?? "whole",
        how: d.codebase?.how ?? "",
        units: d.codebase?.units ?? 0,
        reused: 0,
        refreshed: 0,
        step: "Finding the units of the repository",
        combiningSince: null,
        error: null,
        usage: STUDIO_NO_USAGE,
        startedAt: at,
        finishedAt: null,
        asIs: d.codebase?.asIs ?? [],
      },
    }));
    this.studio.runInBackground(projectId, "codebase", async () => {
      try {
        const say = (step: string) => this.patch(projectId, { step });
        const read = await this.read(projectId, null, say);
        const has = this.studio.doc(projectId).codebase?.asIs.length ?? 0;
        if (read.todo > 0 || has === 0) {
          say("Putting the parts together into one map of what is built");
          await this.map(projectId, null);
        }
        this.finish(projectId, "whole");
        this.studio.currentApp.afterMapping(projectId);
        // With the old app read too, matching the two starts by itself.
        setImmediate(() => this.studio.matching.maybeStart(projectId, this.studio.doc(projectId)));
      } catch (error) {
        this.patch(projectId, {
          status: "failed",
          error: plainError(error),
          step: null,
          finishedAt: this.at(),
        });
      }
    });
    return this.studio.view(projectId);
  }

  /**
   * Before a whole gap analysis: read again what changed since the code was read, so the map it
   * works from is never older than the code. Answers the files that changed.
   */
  async sync(projectId: string, say: (step: string) => void): Promise<string[]> {
    const cb = this.studio.doc(projectId).codebase;
    if (cb?.status !== "done" || cb.scope !== "whole") return [];
    const read = await this.read(projectId, null, say);
    if (read.todo === 0) return [];
    say("Updating the map of what is built");
    await this.map(projectId, null);
    this.finish(projectId, "whole");
    return read.changed;
  }

  /** Read one area's code, only what is new or changed, and put what it does on the map. */
  async readArea(
    projectId: string,
    area: StudioArea,
    say: (step: string) => void,
  ): Promise<AreaRead> {
    if (area.code.length === 0) return { files: 0, kept: 0, changed: [] };
    const at = this.at();
    this.studio.update(projectId, (d) => ({
      ...d,
      codebase: d.codebase ?? {
        status: "done",
        scope: "areas",
        how: "",
        units: 0,
        reused: 0,
        refreshed: 0,
        step: null,
        combiningSince: null,
        error: null,
        usage: STUDIO_NO_USAGE,
        startedAt: at,
        finishedAt: null,
        asIs: [],
      },
    }));
    const read = await this.read(projectId, area, say);
    const failed = this.studio
      .doc(projectId)
      .appProfiles.find((p) => read.modules.includes(p.module) && p.status === "failed");
    if (failed) throw new Error(`${failed.module} couldn't be read: ${failed.error}`);
    const known = (this.studio.doc(projectId).codebase?.asIs ?? []).flatMap((d) => d.capabilities);
    if (read.todo > 0 || !known.some((c) => holds(area, c))) {
      say("Putting together what this area does today");
      await this.map(projectId, area);
    }
    this.finish(projectId, this.studio.doc(projectId).codebase?.scope ?? "areas");
    return { files: read.files, kept: read.files - read.changed.length, changed: read.changed };
  }

  /** Read the parts of an area, or of everything, whose files changed or were never read. */
  private async read(
    projectId: string,
    area: StudioArea | null,
    say: (step: string) => void,
  ): Promise<{ todo: number; files: number; changed: string[]; modules: string[] }> {
    const root = this.studio.deps.project(projectId).path;
    const { units, how } = detectUnits(root);
    const doc = this.studio.doc(projectId);
    const parts = partsToRead(
      root,
      productFiles(readable(filesUnder(root)), units),
      units,
      doc.appProfiles.map((p) => ({
        module: p.module,
        folders: p.folders,
        hash: p.hash,
        done: p.status === "done",
      })),
      area ? { name: area.name, folders: area.code } : null,
    );
    const modules = parts.map((p) => p.module);
    const todo = parts.filter((p) => !p.fresh).sort((a, b) => byPath(a.module, b.module));
    this.studio.update(projectId, (d) => ({
      ...d,
      appProfiles: [
        // Reading everything drops the parts that are gone; an area leaves the others alone.
        ...d.appProfiles.filter((p) => area !== null && !modules.includes(p.module)),
        ...parts.map(
          (p) =>
            d.appProfiles.find((x) => x.module === p.module) ??
            StudioAppProfile.parse({
              module: p.module,
              folders: p.folders,
              status: "waiting",
              files: p.files.length,
              at: this.at(),
            }),
        ),
      ].sort((a, b) => byPath(a.module, b.module)),
    }));
    let done = 0;
    const changed: string[] = [];
    const batches = new Map<string, { done: number; of: number }>();
    const tell = () => {
      const now = [...batches].map(([u, b]) => `${u === "." ? "the code" : u} ${b.done}/${b.of}`);
      const kept = parts.length - todo.length;
      if (!area) this.patch(projectId, { how, units: parts.length, reused: kept, refreshed: done });
      if (todo.length === 0) return;
      say(
        `Reading the code: ${done} of ${todo.length} parts done${kept ? `, ${kept} unchanged and kept` : ""}${now.length ? ` (reading ${now.join(", ")})` : ""}`,
      );
    };
    tell();
    // As many parts at once as the widget on Current apps says for the new app's code read.
    const dialed = this.studio.dials.start(projectId, "readNew");
    try {
      await eachDialed(
        todo,
        dialed.lanes,
        (p) =>
          inUnit(`readNew:${p.module}`, async () => {
            this.setProfile(projectId, p.module, {
              status: "profiling",
              error: null,
              at: this.at(),
            });
            let usage: StudioUsage | null = null;
            const asked = await readUnit(
              this.studio,
              projectId,
              root,
              p.module,
              p,
              (u) => {
                usage = usage ? addStudioUsage(usage, u) : u;
                this.addUsage(projectId, u);
              },
              (n, of) => {
                batches.set(p.module, { done: n, of });
                tell();
              },
            );
            batches.delete(p.module);
            changed.push(...asked.changed);
            this.setProfile(
              projectId,
              p.module,
              asked.ok
                ? {
                    status: "done",
                    // A part some of which couldn't be read is tried again the next time.
                    hash:
                      asked.data.support || asked.data.filesRead >= readCount(p) ? p.hash : null,
                    ...asked.data,
                    folders: p.folders,
                    files: p.files.length,
                    usage,
                    error: null,
                    at: this.at(),
                  }
                : { status: "failed", usage, error: asked.error, at: this.at() },
            );
            done++;
            tell();
          }),
        dialed.listen,
      );
    } finally {
      dialed.end();
    }
    return {
      todo: todo.length,
      files: parts.reduce((n, p) => n + p.files.length, 0),
      changed,
      modules,
    };
  }

  /** The roll-up: what is built, as areas and capabilities, for everything read or one area. */
  private async map(projectId: string, area: StudioArea | null) {
    const doc = this.studio.doc(projectId);
    const done = doc.appProfiles.filter((p) => p.status === "done");
    const profiles = area ? done.flatMap((p) => within(p, area)) : done;
    if (profiles.length === 0) return;
    const names = doc.domains.flatMap((d) => d.capabilities.map((c) => c.name));
    const since = this.at();
    const rolled = await rollUp(
      this.studio,
      projectId,
      profiles,
      names,
      area,
      (u) => this.addUsage(projectId, u),
      (n, of) =>
        this.patch(projectId, {
          // "N of M" is what the bar counts: the batches finished, not the one under way.
          step:
            of > 1
              ? `Combining the parts into one map: ${n - 1} of ${of} batches done, now batch ${n}`
              : "Combining the parts into one map",
          combiningSince: since,
        }),
    );
    this.patch(projectId, { combiningSince: null });
    if (!rolled) {
      if (area) throw new Error("What the area does couldn't be put together. Try again.");
      return;
    }
    const before = doc.codebase?.asIs ?? [];
    const was = area
      ? before
          .map((d) => ({ ...d, capabilities: d.capabilities.filter((c) => !holds(area, c)) }))
          .filter((d) => d.capabilities.length > 0)
      : [];
    // Decisions made before are kept; names shared across areas not decided yet are asked.
    const asIs = await reconcileAsIs(
      this.studio,
      projectId,
      keepDecisions(before, area ? mergeAreas([...was, ...rolled]) : rolled),
      (u) => this.addUsage(projectId, u),
      (step) => this.patch(projectId, { step }),
    );
    this.patch(projectId, { asIs });
  }

  /** The code's findings written again from what was read, and the step closed. */
  private finish(projectId: string, scope: StudioCodebase["scope"]) {
    const at = this.at();
    this.studio.update(projectId, (d) => {
      const read = d.appProfiles.filter((p) => p.status === "done");
      const failed = d.appProfiles.filter((p) => p.status === "failed").length;
      const tags = new Map(d.evidence.map((e) => [e.id, e.capabilityId]));
      const found = read
        .flatMap((p) => evidenceOf(p, at))
        .map((e) => ({ ...e, capabilityId: tags.get(e.id) ?? null }));
      return {
        ...d,
        evidence: [...d.evidence.filter((e) => !e.id.startsWith("app:")), ...found],
        codeEvidence: { status: "done", hash: null, count: found.length, error: null, at },
        codebase: d.codebase
          ? {
              ...d.codebase,
              scope,
              units: d.appProfiles.length,
              status: read.length > 0 ? "done" : "failed",
              step: null,
              error:
                read.length === 0
                  ? "No unit could be mapped. Check the agent in Settings, Agents, and try again."
                  : failed > 0
                    ? `${failed} ${failed === 1 ? "unit" : "units"} couldn't be mapped; Refresh tries them again.`
                    : null,
              finishedAt: at,
            }
          : d.codebase,
      };
    });
  }

  private addUsage(projectId: string, u: StudioUsage) {
    this.studio.update(projectId, (d) =>
      d.codebase
        ? { ...d, codebase: { ...d.codebase, usage: addStudioUsage(d.codebase.usage, u) } }
        : d,
    );
  }

  private patch(projectId: string, fields: Partial<StudioCodebase>) {
    this.studio.update(projectId, (d) =>
      d.codebase ? { ...d, codebase: { ...d.codebase, ...fields } } : d,
    );
  }

  private setProfile(projectId: string, unit: string, fields: Partial<StudioAppProfile>) {
    this.studio.update(projectId, (d) => ({
      ...d,
      appProfiles: d.appProfiles.map((p) => (p.module === unit ? { ...p, ...fields } : p)),
    }));
  }

  private at(): string {
    return this.studio.now().toISOString();
  }
}

const readCount = (p: Part) => p.files.length;

/** Whether a capability the code has is in an area, by where it is done. */
const holds = (area: StudioArea, c: { at: string[] }) =>
  c.at.length > 0 && c.at.filter((a) => inFolders(area.code, fileOf(a))).length * 2 >= c.at.length;

/** What of a part belongs to an area; nothing when none of it does. */
function within(p: StudioAppProfile, area: StudioArea): StudioAppProfile[] {
  const here = (items: StudioCodeItem[]) => items.filter((i) => inFolders(area.code, fileOf(i.at)));
  const cut = {
    ...p,
    features: here(p.features),
    unfinished: here(p.unfinished),
    screens: here(p.screens),
    endpoints: here(p.endpoints),
  };
  return cut.features.length + cut.unfinished.length + cut.endpoints.length > 0 ? [cut] : [];
}

/** A codebase map left running by a server that stopped reads as failed, its units too. */
export function settleCodebase(doc: StudioDoc, running: boolean, why: string): StudioDoc {
  if (running || doc.codebase?.status !== "indexing") return doc;
  return {
    ...doc,
    codebase: { ...doc.codebase, status: "failed", step: null, error: why },
    appProfiles: doc.appProfiles.map((p) =>
      p.status === "profiling" || p.status === "waiting"
        ? { ...p, status: "failed" as const, error: why }
        : p,
    ),
  };
}
