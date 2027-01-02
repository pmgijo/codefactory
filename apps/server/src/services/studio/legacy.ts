import type {
  SetStudioSystemsRequest,
  StudioArea,
  StudioDoc,
  StudioLegacyCheck,
  StudioLegacyInventory,
  StudioLegacyModule,
  StudioLegacyView,
  StudioSource,
  StudioView,
  UpdateLegacyFeatureRequest,
  UpdateLegacyFeaturesRequest,
  UpdateLegacyRuleRequest,
} from "@codefactory/contracts";
import { badRequest, conflict, notFound } from "../errors";
import { areaCapabilities } from "./area-scope";
import { askJson, eachLimited } from "./ask";
import type { AreaRead } from "./codebase";
import { droppedCalled } from "./dropped-calls";
import { byPath, hashOfFiles, piecesOf, warmFingerprints } from "./folders";
import { inUnit } from "./job-dials";
import { applyFeature, applyFeatures } from "./legacy-batch";
import {
  legacyCodeFiles,
  legacyModules,
  legacyRoot,
  moduleCodeName,
  readInventory,
  readInventoryVersioned,
  writeModule,
} from "./legacy-files";
import { joinAnswers } from "./legacy-match";
import { matchModules } from "./legacy-matching";
import { LEGACY_SYSTEM, LegacyAnswer, legacyPrompt, mergeLegacy } from "./legacy-scan";
import { eachDialed } from "./parity-pace";
import { type Part, partsToRead } from "./reading-parts";
import type { StudioService } from "./studio-service";

/** Modules mapped at the same time, and pieces of one. */
/** How often a module says how far it is. */
const PROGRESS_MS = 4_000;
const PIECE_LANES = 2;

/**
 * Legacy mapping: the legacy source's code, all of it or one area's, read piece by piece into
 * features (matched to capabilities), business rules and contracts, kept as one JSON file per
 * module in the project. Only what changed since is ever read again.
 * The person decides each feature's treatment (carry over, linked to a target epic, or retire)
 * and each rule's fate (keep, change, retire).
 */
/** A module in a dot folder, such as .github: never product code. */
const dotted = (module: string) => module.split("/").some((part) => part.startsWith("."));

export class StudioLegacy {
  constructor(private readonly studio: StudioService) {}

  private projectRoot(projectId: string): string {
    return this.studio.deps.project(projectId).path;
  }

  source(doc: StudioDoc): StudioSource | null {
    return doc.sources.find((s) => s.kind === "legacy") ?? null;
  }

  view(projectId: string, doc: StudioDoc): StudioLegacyView {
    const source = this.source(doc);
    if (!source)
      return {
        sourceId: null,
        modules: [],
        scans: doc.legacyScans,
        inventory: [],
        inventoryVersion: "",
      };
    let modules: string[] = [];
    try {
      modules = legacyModules(legacyRoot(this.projectRoot(projectId), source.path));
    } catch {
      // The folder is gone: the inventory still shows.
    }
    // A module read from a dot folder (.github and the like) earlier holds no product code.
    const read0 = readInventoryVersioned(this.projectRoot(projectId));
    const inventory = read0.modules.filter((m) => !dotted(m.module));
    // Once the old app has been read, its parts are the modules that hold code; before that, its
    // folders.
    const read = doc.legacyScans.map((s) => s.module);
    return {
      sourceId: source.id,
      modules: [
        ...new Set([...(read.length > 0 ? read : modules), ...inventory.map((m) => m.module)]),
      ]
        .filter((m) => !dotted(m))
        .sort(byPath),
      scans: doc.legacyScans,
      inventory,
      inventoryVersion: read0.version,
    };
  }

  /** The inventory alone, with its version: what the view leaves out over HTTP. */
  inventory(projectId: string): StudioLegacyInventory {
    const { version, modules } = readInventoryVersioned(this.projectRoot(projectId));
    return { version, inventory: modules.filter((m) => !dotted(m.module)) };
  }

  /** Start scanning one module; 409 `studio_legacy_scanning` while it runs. */
  scan(projectId: string, module: string): StudioView {
    const root = this.root(projectId);
    const job = `legacy:${module}`;
    if (this.studio.isRunning(projectId, job)) {
      throw conflict(`${module} is already being scanned`, "studio_legacy_scanning");
    }
    const files = legacyCodeFiles(root, module);
    if (files.length === 0)
      throw badRequest(`${module} has no code to read`, "studio_legacy_empty");
    const part = { module, folders: [], files, hash: hashOfFiles(root, files), fresh: false };
    this.mark(projectId, [part]);
    this.studio.runInBackground(projectId, job, async () => {
      await this.read(projectId, root, part, null);
      setImmediate(() => this.studio.matching.maybeStart(projectId, this.studio.doc(projectId)));
    });
    return this.studio.view(projectId);
  }

  /**
   * Map the whole old app: every module with code, a few at a time, skipping a module whose
   * code hasn't changed since it was last mapped. 409 while a mapping runs.
   */
  mapAll(projectId: string): StudioView {
    const root = this.root(projectId);
    if (this.studio.anyRunning(projectId, "legacy:") || this.studio.anyRunning(projectId, "area:"))
      throw conflict("The old app is already being mapped", "studio_legacy_scanning");
    // Which modules changed is worked out in the background: after a restart it reads every file.
    this.check(projectId, { status: "checking", step: "Checking what changed", changed: null });
    this.studio.runInBackground(projectId, "legacy:all", async () => {
      try {
        await this.warm(projectId, root);
        const todo = this.parts(projectId, root, null).filter((p) => !p.fresh);
        this.check(projectId, { status: "done", step: null, changed: todo.length });
        this.mark(projectId, todo);
        const dialed = this.studio.dials.start(projectId, "readOld");
        try {
          await eachDialed(
            todo,
            dialed.lanes,
            (p) => this.read(projectId, root, p, null).then(() => {}),
            dialed.listen,
          );
        } finally {
          dialed.end();
        }
      } catch (error) {
        this.check(projectId, {
          status: "done",
          step: `Couldn't check: ${String(error)}`,
          changed: null,
        });
      }
      // Matching starts by itself once the new app is read too.
      setImmediate(() => this.studio.matching.maybeStart(projectId, this.studio.doc(projectId)));
    });
    return this.studio.view(projectId);
  }

  private check(projectId: string, c: Omit<StudioLegacyCheck, "at">) {
    const at = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({ ...d, legacyCheck: { ...c, at } }));
  }

  /** Fingerprint the old app's files a slice at a time, saying how far it is. */
  private async warm(projectId: string, root: string, say?: (step: string) => void) {
    const files = legacyCodeFiles(root);
    let last = 0;
    await warmFingerprints(root, files, (done, total) => {
      // A line now and then, not one per slice.
      if (done < total && done - last < Math.max(500, total / 50)) return;
      last = done;
      const step = `Checking what changed: ${done.toLocaleString()} of ${total.toLocaleString()} files`;
      if (say) say(step);
      else this.check(projectId, { status: "checking", step, changed: null });
    });
  }

  /** Before a gap analysis: read again the modules already mapped whose code changed since. */
  async sync(projectId: string, say: (step: string) => void): Promise<string[]> {
    const doc = this.studio.doc(projectId);
    if (!this.source(doc) || doc.legacyScans.length === 0) return [];
    const root = this.root(projectId);
    const known = new Set(doc.legacyScans.map((s) => s.module));
    await this.warm(projectId, root, say);
    const parts = this.parts(projectId, root, null).filter((p) => known.has(p.module));
    return this.readAll(projectId, root, parts, null, say);
  }

  /** Read an area's legacy code, only what is new or changed. */
  async readArea(
    projectId: string,
    area: StudioArea,
    say: (step: string) => void,
  ): Promise<AreaRead> {
    const root = this.root(projectId);
    await this.warm(projectId, root, say);
    const parts = this.parts(projectId, root, area);
    const changed = await this.readAll(projectId, root, parts, area, say);
    const failed = this.studio
      .doc(projectId)
      .legacyScans.find((s) => s.status === "failed" && parts.some((p) => p.module === s.module));
    if (failed) throw new Error(`${failed.module} couldn't be read: ${failed.error}`);
    const files = parts.reduce((n, p) => n + p.files.length, 0);
    return { files, kept: files - changed.length, changed };
  }

  private async readAll(
    projectId: string,
    root: string,
    parts: Part[],
    area: StudioArea | null,
    say: (step: string) => void,
  ): Promise<string[]> {
    const todo = parts.filter((p) => !p.fresh);
    this.mark(projectId, todo);
    const changed: string[] = [];
    let done = 0;
    const tell = () =>
      say(`Reading the old app's code: ${done} of ${todo.length} parts that changed or are new`);
    if (todo.length > 0) tell();
    const dialed = this.studio.dials.start(projectId, "readOld");
    try {
      await eachDialed(
        todo,
        dialed.lanes,
        async (p) => {
          changed.push(
            ...(await inUnit(`readOld:${p.module}`, () => this.read(projectId, root, p, area))),
          );
          done++;
          tell();
        },
        dialed.listen,
      );
    } finally {
      dialed.end();
    }
    // An area reads both apps before it compares them, so it matches here, once both are read.
    if (area)
      await matchModules(
        this.studio,
        projectId,
        parts.map((p) => p.module),
        this.capabilities(projectId, area),
      );
    return changed;
  }

  private root(projectId: string): string {
    const source = this.source(this.studio.doc(projectId));
    if (!source) throw conflict("Add the old app's folder as a source first", "studio_no_legacy");
    return legacyRoot(this.projectRoot(projectId), source.path);
  }

  private parts(projectId: string, root: string, area: StudioArea | null): Part[] {
    const doc = this.studio.doc(projectId);
    const mapped = new Set(readInventory(this.projectRoot(projectId)).map((m) => m.module));
    // Read in the order the modules are listed.
    return (
      partsToRead(
        root,
        legacyCodeFiles(root),
        legacyModules(root),
        doc.legacyScans.map((s) => ({
          module: s.module,
          folders: s.folders,
          hash: s.hash,
          done: s.status === "done" && mapped.has(s.module),
        })),
        area ? { name: area.name, folders: area.legacy } : null,
      )
        // Files in a dot folder (.github and the like) form a part of their own: it holds no
        // product code, so it isn't read. Every other part's files stay as they were.
        .filter((p) => !dotted(p.module))
        .sort((a, b) => byPath(a.module, b.module))
    );
  }

  /** Show the parts as being read. */
  private mark(projectId: string, parts: Part[]) {
    const names = new Set(parts.map((p) => p.module));
    const startedAt = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({
      ...d,
      legacyScans: [
        ...parts.map((p) => ({
          module: p.module,
          folders: p.folders,
          status: "scanning" as const,
          startedAt,
          error: null,
          hash: null,
          progress: null,
        })),
        ...d.legacyScans.filter((s) => !names.has(s.module)),
      ],
    }));
  }

  /** The capabilities legacy features can belong to: the area's own, or all of them. */
  private capabilities(projectId: string, area: StudioArea | null) {
    const doc = this.studio.doc(projectId);
    const mine = area
      ? areaCapabilities(doc, area, readInventory(this.projectRoot(projectId)))
      : null;
    return doc.domains.flatMap((d) =>
      d.capabilities.flatMap((cap) => (!mine || mine.has(cap.id) ? [{ area: d.name, cap }] : [])),
    );
  }

  /** Show how much of a module is read; answers when it was told. */
  private tellProgress(projectId: string, module: string, done: number, total: number): number {
    this.studio.update(projectId, (d) => ({
      ...d,
      legacyScans: d.legacyScans.map((s) =>
        s.module === module && s.status === "scanning" ? { ...s, progress: { done, total } } : s,
      ),
    }));
    return Date.now();
  }

  /** Read one part, a piece at a time, into its inventory; answers the files read afresh. */
  private async read(
    projectId: string,
    legacy: string,
    part: Part,
    area: StudioArea | null,
  ): Promise<string[]> {
    const changed = new Set(part.files);
    let error: string | null = null;
    try {
      const pieces = piecesOf(legacy, part.files);
      const answers: LegacyAnswer[] = pieces.map(() => ({ features: [], contracts: [] }));
      let read = 0;
      let told = this.tellProgress(projectId, part.module, 0, pieces.length);
      await eachLimited(pieces, PIECE_LANES, async (piece, i) => {
        const asked = await askJson(
          this.studio,
          projectId,
          "studio.legacy",
          LEGACY_SYSTEM,
          legacyPrompt(piece.text),
          LegacyAnswer,
          {
            reuse: true,
            onReuse: () => {
              for (const f of piece.files) changed.delete(f);
            },
          },
        );
        if (asked.ok) answers[i] = asked.data;
        else error = asked.error;
        read++;
        // The record is an event log: progress is written now and then, not for each piece.
        if (read === pieces.length || Date.now() - told >= PROGRESS_MS)
          told = this.tellProgress(projectId, part.module, read, pieces.length);
      });
      if (!error) {
        const root = this.projectRoot(projectId);
        const inventory = readInventory(root);
        const joined = joinAnswers(answers);
        const caps = this.capabilities(projectId, area);
        // Matching waits until both apps are read (`legacy-matching.ts`): a feature keeps the
        // capability it was matched to before, and the rest are matched then.
        const features = joined.features;
        writeModule(
          root,
          mergeLegacy(
            inventory.find((m) => m.module === part.module) ?? null,
            { ...joined, features },
            {
              module: part.module,
              code: moduleCodeName(
                part.module,
                inventory.filter((m) => m.module !== part.module).map((m) => m.code),
              ),
              at: this.studio.now().toISOString(),
              capabilityIds: new Set(caps.map((c) => c.cap.id)),
            },
          ),
        );
      }
    } catch (e) {
      error = String(e);
    }
    this.studio.update(projectId, (d) => ({
      ...d,
      legacyScans: d.legacyScans.map((s) =>
        s.module === part.module
          ? {
              ...s,
              status: error ? "failed" : "done",
              progress: null,
              error,
              hash: error ? null : part.hash,
            }
          : s,
      ),
    }));
    return [...changed];
  }

  /** Say what becomes of many systems the old app calls: same, changed too, or no longer called. */
  setSystems(projectId: string, req: SetStudioSystemsRequest): StudioView {
    this.studio.update(projectId, (d) => {
      const asked = new Map(req.items.map((i) => [i.system.toLowerCase(), i]));
      const keep = (list: string[]) => list.filter((s) => !asked.has(s.toLowerCase()));
      return {
        ...d,
        changedSystems: [
          ...keep(d.changedSystems),
          ...req.items.filter((i) => i.state === "changed").map((i) => i.system),
        ],
        droppedSystems: [
          ...keep(d.droppedSystems),
          ...req.items.filter((i) => i.state === "dropped").map((i) => i.system),
        ],
        sameSystems: [
          ...keep(d.sameSystems),
          ...req.items.filter((i) => i.state === "same").map((i) => i.system),
        ],
      };
    });
    // Whether the new app still calls a system marked no longer called, looked for in its code.
    if (!this.studio.isRunning(projectId, "dropped-calls"))
      this.studio.runInBackground(projectId, "dropped-calls", async () => {
        await new Promise<void>((resolve) => setImmediate(resolve));
        const root = this.projectRoot(projectId);
        const doc = this.studio.doc(projectId);
        const found = droppedCalled(root, doc, readInventory(root));
        this.studio.update(projectId, (d) => ({ ...d, droppedCalled: found }));
      });
    return this.studio.view(projectId);
  }

  /** Say whether another system the old app calls changes with the new app. */
  setSystem(projectId: string, system: string, changed: boolean): StudioView {
    this.studio.update(projectId, (d) => ({
      ...d,
      changedSystems: changed
        ? [...new Set([...d.changedSystems, system])]
        : d.changedSystems.filter((s) => s !== system),
      droppedSystems: d.droppedSystems.filter((s) => s.toLowerCase() !== system.toLowerCase()),
    }));
    return this.studio.view(projectId);
  }

  /** Change one module's inventory and save it. */
  private change(
    projectId: string,
    find: (m: StudioLegacyModule) => boolean,
    what: string,
    f: (m: StudioLegacyModule) => StudioLegacyModule,
  ): StudioView {
    this.studio.doc(projectId);
    const root = this.projectRoot(projectId);
    const mod = readInventory(root).find(find);
    if (!mod) throw notFound(`No ${what}`, "studio_legacy_not_found");
    writeModule(root, f(mod));
    return this.studio.view(projectId);
  }

  updateFeature(projectId: string, featureId: string, req: UpdateLegacyFeatureRequest): StudioView {
    return this.change(
      projectId,
      (m) => m.features.some((f) => f.id === featureId),
      `legacy feature ${featureId}`,
      (m) => ({
        ...m,
        features: m.features.map((f) => (f.id !== featureId ? f : applyFeature(f, req))),
      }),
    );
  }

  /** The person's call on many old features at once, each module's file written once. */
  updateFeatures(projectId: string, req: UpdateLegacyFeaturesRequest): StudioView {
    this.studio.doc(projectId);
    applyFeatures(this.projectRoot(projectId), req);
    return this.studio.view(projectId);
  }

  updateRule(projectId: string, ruleId: string, req: UpdateLegacyRuleRequest): StudioView {
    return this.change(
      projectId,
      (m) => m.features.some((f) => f.rules.some((r) => r.id === ruleId)),
      `business rule ${ruleId}`,
      (m) => ({
        ...m,
        features: m.features.map((f) => ({
          ...f,
          rules: f.rules.map((r) =>
            r.id !== ruleId
              ? r
              : {
                  ...r,
                  status: req.status,
                  newStatement: req.status === "changed" ? (req.newStatement ?? null) : null,
                  reason: req.status === "retired" ? (req.reason ?? null) : null,
                },
          ),
        })),
      }),
    );
  }
}
