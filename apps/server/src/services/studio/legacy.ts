import { createHash } from "node:crypto";
import type {
  StudioDoc,
  StudioLegacyModule,
  StudioLegacyView,
  StudioSource,
  StudioView,
  UpdateLegacyFeatureRequest,
  UpdateLegacyRuleRequest,
} from "@codefactory/contracts";
import { badRequest, conflict, notFound } from "../errors";
import { eachLimited } from "./ask";
import {
  legacyModules,
  legacyRoot,
  moduleCode,
  moduleCodeName,
  readInventory,
  writeModule,
} from "./legacy-files";
import { LEGACY_SYSTEM, LegacyAnswer, legacyPrompt, mergeLegacy } from "./legacy-scan";
import { parseJsonObject } from "./prompts";
import type { StudioService } from "./studio-service";

interface Prepared {
  module: string;
  hash: string;
  prompt: string;
  capabilityIds: Set<string>;
}

/** Modules mapped at the same time. */
const LEGACY_LANES = 3;

const hashOf = (text: string) => createHash("sha1").update(text).digest("hex");

/** How long the agent may take on one module. */
const LEGACY_TIMEOUT_MS = 600_000;

/**
 * Legacy mapping: the legacy source's modules, scanned one at a time into features (mapped to
 * capabilities), business rules and contracts, kept as one JSON file per module in the project.
 * The person decides each feature's treatment (carry over, linked to a target epic, or retire)
 * and each rule's fate (keep, change, retire).
 */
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
    if (!source) return { sourceId: null, modules: [], scans: doc.legacyScans, inventory: [] };
    let modules: string[] = [];
    try {
      modules = legacyModules(legacyRoot(this.projectRoot(projectId), source.path));
    } catch {
      // The folder is gone: the inventory still shows.
    }
    return {
      sourceId: source.id,
      modules,
      scans: doc.legacyScans,
      inventory: readInventory(this.projectRoot(projectId)),
    };
  }

  /** Start scanning one module; 409 `studio_legacy_scanning` while it runs. */
  scan(projectId: string, module: string): StudioView {
    const doc = this.studio.doc(projectId);
    const source = this.source(doc);
    if (!source)
      throw conflict("Add the legacy app's folder as a source first", "studio_no_legacy");
    const job = `legacy:${module}`;
    if (this.studio.isRunning(projectId, job)) {
      throw conflict(`${module} is already being scanned`, "studio_legacy_scanning");
    }
    const root = legacyRoot(this.projectRoot(projectId), source.path);
    const code = moduleCode(root, module);
    if (code.files === 0) throw badRequest(`${module} has no code to read`, "studio_legacy_empty");
    const one = this.prepare(projectId, doc, module, code);
    this.studio.runInBackground(projectId, job, () => this.run(projectId, one));
    return this.studio.view(projectId);
  }

  /**
   * Map the whole legacy app: every module with code, a few at a time, skipping a module whose
   * code hasn't changed since it was last mapped. 409 while a mapping runs.
   */
  mapAll(projectId: string): StudioView {
    const doc = this.studio.doc(projectId);
    const source = this.source(doc);
    if (!source) throw conflict("Add the legacy app first", "studio_no_legacy");
    if (this.studio.anyRunning(projectId, "legacy:"))
      throw conflict("The legacy app is already being mapped", "studio_legacy_scanning");
    const root = legacyRoot(this.projectRoot(projectId), source.path);
    const mapped = new Set(readInventory(this.projectRoot(projectId)).map((m) => m.module));
    const todo = legacyModules(root).flatMap((module) => {
      const code = moduleCode(root, module);
      if (code.files === 0) return [];
      const hash = hashOf(code.text);
      const last = doc.legacyScans.find((s) => s.module === module);
      if (last?.status === "done" && last.hash === hash && mapped.has(module)) return [];
      return [this.prepare(projectId, doc, module, code)];
    });
    if (todo.length > 0)
      this.studio.runInBackground(projectId, "legacy:all", () =>
        eachLimited(todo, LEGACY_LANES, (one) => this.run(projectId, one)),
      );
    return this.studio.view(projectId);
  }

  /** Mark a module as being mapped and build its prompt. */
  private prepare(
    projectId: string,
    doc: StudioDoc,
    module: string,
    code: { text: string; cut: boolean },
  ): Prepared {
    const startedAt = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({
      ...d,
      legacyScans: [
        { module, status: "scanning" as const, startedAt, error: null, hash: null },
        ...d.legacyScans.filter((s) => s.module !== module),
      ],
    }));
    const capabilities = doc.domains.flatMap((d) =>
      d.capabilities.map((c) => ({ id: c.id, label: `${d.name} › ${c.name}` })),
    );
    return {
      module,
      hash: hashOf(code.text),
      prompt: legacyPrompt({ module, code: code.text, cut: code.cut, capabilities }),
      capabilityIds: new Set(capabilities.map((c) => c.id)),
    };
  }

  private async run(projectId: string, { module, hash, prompt, capabilityIds }: Prepared) {
    let error: string | null = null;
    try {
      const text = await this.studio.complete(projectId, "studio.legacy", LEGACY_SYSTEM, prompt, {
        timeoutMs: LEGACY_TIMEOUT_MS,
      });
      const answer = LegacyAnswer.safeParse(parseJsonObject(text));
      if (!answer.success) {
        error =
          text === null
            ? "No agent answered. Check that an agent is installed and signed in (Settings, Agents)."
            : "The agent's answer couldn't be read. Scan the module again.";
      } else {
        const root = this.projectRoot(projectId);
        const old = readInventory(root).find((m) => m.module === module) ?? null;
        writeModule(
          root,
          mergeLegacy(old, answer.data, {
            module,
            code: moduleCodeName(module),
            at: this.studio.now().toISOString(),
            capabilityIds,
          }),
        );
      }
    } catch (e) {
      error = String(e);
    }
    this.studio.update(projectId, (d) => ({
      ...d,
      legacyScans: d.legacyScans.map((s) =>
        s.module === module
          ? { ...s, status: error ? "failed" : "done", error, hash: error ? null : hash }
          : s,
      ),
    }));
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
        features: m.features.map((f) =>
          f.id !== featureId
            ? f
            : {
                ...f,
                ...(req.treatment !== undefined ? { treatment: req.treatment } : {}),
                ...(req.capabilityId !== undefined ? { capabilityId: req.capabilityId } : {}),
                // A retired feature is built by no epic.
                ...(req.epicId !== undefined ? { epicId: req.epicId } : {}),
                ...(req.treatment === "retire" ? { epicId: null } : {}),
              },
        ),
      }),
    );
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
