import {
  type DismissStudioFindingsRequest,
  type OverviewAnalysis,
  PRODUCT_STUDIO_ENV,
  type Project,
  type Settings,
  STUDIO_CODE_SOURCE,
  STUDIO_NO_USAGE,
  StudioDoc,
  type StudioHandoff,
  type StudioStart,
  type StudioStoryProgress,
  type StudioUsage,
  type StudioView,
} from "@codefactory/contracts";
import { conflict, notFound } from "../errors";
import type { BriefFiles } from "../requirements/files";
import type { SourceReaders } from "../requirements/sources";
import type { CompleteUsage, ModelChoice } from "../utility";
import { StudioAreasWork } from "./areas";
import { StudioBrainstorms } from "./brainstorm";
import { StudioBuiltCheckWork } from "./built-check";
import { codeStatus, StudioCodebaseWork } from "./codebase";
import { StudioCurrentAppWork } from "./current-app";
import { StudioEvidenceWork } from "./evidence";
import { StudioExplainWork } from "./explain";
import { StudioGapTitles } from "./gap-titles";
import { type StudioFactoryPort, StudioHandoffWork } from "./handoff";
import { StudioHomeChecker } from "./home-check";
import { settleInterrupted } from "./interrupted";
import { currentUnit, JobDials, modelFor } from "./job-dials";
import { StudioLegacy } from "./legacy";
import { StudioLegacyMatching } from "./legacy-matching";
import { adoptMap, syncMap } from "./map-files";
import { firstModels, modelKind } from "./models";
import { StudioParityWork } from "./parity";
import { StudioReviewWork } from "./review";
import { StudioReworkWork } from "./review-rework";
import { StudioScans } from "./scans";
import { StudioScopeTagger } from "./scope-tagging";
import { StudioSignals } from "./signals";
import { StudioSpecialists } from "./specialists";
import type { StudioStore } from "./store";
import { StudioStories } from "./stories";
import { studioSummary } from "./summary";
import { StudioSynthesis } from "./synthesis";
import { StudioVision, visionFile } from "./vision";
import { StudioGoalCheckWork } from "./vision-check";
import { StudioVisionTalkWork } from "./vision-talk";

/** A one-shot utility-model call (`UtilityService.complete`); null when no model answered. */
export type StudioComplete = (
  job: string,
  system: string,
  prompt: string,
  opts?: {
    /** Asked before the utility model (`models.ts`). */
    first?: ModelChoice[];
    timeoutMs?: number;
    /** Told why each agent gave no answer, so the failure can say so. */
    onFailure?: (reason: string) => void;
    /** Told the answering call's tokens and cost, when the provider reports them. */
    onUsage?: (usage: CompleteUsage) => void;
    /** Only these providers may answer. */
    only?: string[];
  },
) => Promise<string | null>;

/** Options of `StudioService.complete`. */
export interface StudioCompleteOptions {
  timeoutMs?: number;
  onFailure?: (reason: string) => void;
  /** Told the call's tokens and cost (after they are recorded as Studio's usage). */
  onUsage?: (usage: StudioUsage) => void;
}

export interface StudioDeps {
  store: StudioStore;
  /** The utility model, for drafting the vision and for scans. */
  complete: StudioComplete;
  /** Whether provider failover keeps new calls off a provider now (`ProviderHealth.isDown`). */
  isDown?: (providerId: string) => boolean;
  /** The models chosen for Studio's steps; without them the utility model runs every step. */
  models?: () => Settings["studioModels"];
  /** GitHub and the factory, for the hand-off; without it hand-off is unavailable. */
  factory?: StudioFactoryPort;
  project: (projectId: string) => Project;
  /** How read sources are read: Requirements' readers (public links, Teams). */
  readers?: SourceReaders;
  /** Where read sources' text is kept, by project and source id. */
  sourceFiles?: BriefFiles;
  /** Clone a legacy repository into `dest` (shallow, with the person's git sign-in). */
  clone?: (url: string, dest: string) => Promise<void>;
  /** Where legacy repositories are cloned, by project. */
  legacyClones?: string;
  /** Record a Studio agent call's tokens and cost in the usage ledger (source `studio`). */
  recordUsage?: (projectId: string, job: string, usage: CompleteUsage) => void;
  /** Studio's tokens and cost on a project, all time and this month, from the usage ledger. */
  usageTotals?: (projectId: string) => StudioView["usage"];
  now?: () => Date;
  log?: (line: string) => void;
  /** Whether Product Studio is switched on; read on every call. Default: the environment. */
  enabled?: () => boolean;
}

/** True when the server runs with `CODEFACTORY_PRODUCT_STUDIO=1`. Read on every call. */
export function productStudioOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[PRODUCT_STUDIO_ENV] === "1";
}

/**
 * Product Studio's records (one per project): reads, the view the UI shows, and writes.
 */
export class StudioService {
  readonly now: () => Date;
  /** Each long job's dial: pieces side by side, and the providers its calls are spread over. */
  readonly dials: JobDials = new JobDials(this);
  /** Background jobs running in this process, by `projectId:job`. */
  private readonly running = new Set<string>();
  /** One area or app at a time: what the areas are, and the work on each. */
  readonly areas: StudioAreasWork = new StudioAreasWork(this);
  /** The vision file, drafted from a paragraph or the brainstorm. */
  readonly vision: StudioVision = new StudioVision(this);
  /** The brainstorm that comes before the vision. */
  readonly visionTalk: StudioVisionTalkWork = new StudioVisionTalkWork(this);
  /** Which of the vision's goals are too general to compare the code with. */
  readonly goalCheck: StudioGoalCheckWork = new StudioGoalCheckWork(this);
  /** Sources: what Studio reads beside the code. */
  readonly scans: StudioScans = new StudioScans(this);
  /** The evidence layer: sources read into claims, each backing a capability. */
  readonly evidence: StudioEvidenceWork = new StudioEvidenceWork(this);
  /** The codebase step: the repository's current state, unit by unit, kept until it changes. */
  readonly codebase: StudioCodebaseWork = new StudioCodebaseWork(this);
  /** Synthesis: the specialist panel turns the evidence into the map, as changes to review. */
  readonly synthesis: StudioSynthesis = new StudioSynthesis(this);
  /** The person's accept or reject of a synthesis's changes. */
  readonly review: StudioReviewWork = new StudioReviewWork(this);
  /** The person's edit of a waiting change, or the panel's rework of it from their note. */
  readonly rework: StudioReworkWork = new StudioReworkWork(this);
  /** Plain answers to what the person asks about a waiting change. */
  readonly explain: StudioExplainWork = new StudioExplainWork(this);
  /** The person's decisions on stories. */
  readonly stories: StudioStories = new StudioStories(this);
  /** Brainstorms on capabilities and epics, whose ideas become proposed stories. */
  readonly brainstorms: StudioBrainstorms = new StudioBrainstorms(this);
  /** The old app's modules, features, business rules and contracts. */
  readonly legacy: StudioLegacy = new StudioLegacy(this);
  /** Matching the old app to the new one, once both are read. */
  readonly matching: StudioLegacyMatching = new StudioLegacyMatching(this);
  readonly scope: StudioScopeTagger = new StudioScopeTagger(this);
  readonly home: StudioHomeChecker = new StudioHomeChecker(this);
  /** The current app's website and the modernisation checklist. */
  readonly currentApp: StudioCurrentAppWork = new StudioCurrentAppWork(this);
  readonly parity: StudioParityWork = new StudioParityWork(this);
  readonly gapTitles: StudioGapTitles = new StudioGapTitles(this);
  /** The code's "built", checked against the vision's target and confirmed by the person. */
  readonly built: StudioBuiltCheckWork = new StudioBuiltCheckWork(this);
  /** The specialists' reviews of epics. */
  readonly specialists: StudioSpecialists = new StudioSpecialists(this);
  /** Change signals: the policy watcher and the signals the person adds. */
  readonly signals: StudioSignals = new StudioSignals(this);
  /** Accepted stories to the factory as GitHub issues, and where they got to. */
  readonly handoffWork: StudioHandoffWork;

  constructor(readonly deps: StudioDeps) {
    this.now = deps.now ?? (() => new Date());
    this.handoffWork = new StudioHandoffWork(this, deps.factory);
  }

  /** Whether Product Studio is switched on. Off, its routes answer 404 and nothing reads it. */
  enabled(): boolean {
    return (this.deps.enabled ?? productStudioOn)();
  }

  /** Throws 404 `studio_off` while Product Studio is switched off. */
  assertOn(): void {
    if (!this.enabled()) throw notFound("Product Studio is switched off", "studio_off");
  }

  /** The project's record, or a new empty one (not saved until something changes). */
  doc(projectId: string): StudioDoc {
    const { path } = this.deps.project(projectId);
    const at = this.now().toISOString();
    // The map in the repository wins when it changed since this machine last wrote or read it.
    const found = this.deps.store.find(projectId);
    if (found) return settleInterrupted(this, adoptMap(found, path, at));
    return adoptMap(StudioDoc.parse({ projectId, createdAt: at, updatedAt: at }), path, at);
  }

  /**
   * An agent call for a project, on the model of its kind (`models.ts`). Its tokens and cost go into the usage ledger as Studio's,
   * so Usage shows them, and to `onUsage` for the run that made it.
   */
  complete(
    projectId: string,
    job: string,
    system: string,
    prompt: string,
    opts: StudioCompleteOptions = {},
  ): Promise<string | null> {
    let reported = false;
    // A call of a job whose dial spreads it goes to the provider with the most room.
    const split = this.dials.splitFor(projectId, job);
    const provider = split?.take(currentUnit()) ?? null;
    const first = firstModels(job, this.deps.models?.());
    const answer = this.deps.complete(job, system, prompt, {
      first: provider ? [modelFor(provider, modelKind(job), first), ...first] : first,
      ...(split ? { only: split.allowed() } : {}),
      timeoutMs: opts.timeoutMs,
      onFailure: opts.onFailure,
      onUsage: (u) => {
        reported = true;
        try {
          this.deps.recordUsage?.(projectId, job, u);
        } catch (error) {
          this.deps.log?.(`studio: recording usage of ${job}: ${String(error)}`);
        }
        opts.onUsage?.({
          calls: 1,
          inputTokens: u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens,
          outputTokens: u.outputTokens,
          costUsd: u.costUsd,
        });
      },
    });
    if (split && provider) void answer.finally(() => split.release(provider)).catch(() => {});
    // A provider that reports no usage still made a call: count it, with no tokens or cost.
    return answer.then((text) => {
      if (text !== null && !reported) {
        opts.onUsage?.({ calls: 1, inputTokens: 0, outputTokens: 0, costUsd: null });
      }
      return text;
    });
  }

  /** Run `job` in the background, once per project at a time; false if it's already running. */
  runInBackground(projectId: string, job: string, work: () => Promise<void>): boolean {
    const key = `${projectId}:${job}`;
    if (this.running.has(key)) return false;
    this.running.add(key);
    void work()
      .catch((error) => this.deps.log?.(`studio: ${job} for ${projectId}: ${String(error)}`))
      .finally(() => this.running.delete(key));
    return true;
  }

  /** True while any Studio job runs, for any project: its agents are working. */
  busy(): boolean {
    return this.running.size > 0;
  }

  isRunning(projectId: string, job: string): boolean {
    return this.running.has(`${projectId}:${job}`);
  }

  /**
   * Forget a background job, so a new one can start at once. The old one's later writes are
   * dropped by its owner (a cancelled run no longer reads as running).
   */
  cancelJob(projectId: string, job: string): void {
    this.running.delete(`${projectId}:${job}`);
  }

  /** True while any job whose name starts with `prefix` runs for the project. */
  anyRunning(projectId: string, prefix: string): boolean {
    for (const key of this.running) if (key.startsWith(`${projectId}:${prefix}`)) return true;
    return false;
  }

  /** Change the record and save it whole; answers the saved record. */
  update(projectId: string, change: (doc: StudioDoc) => StudioDoc): StudioDoc {
    const next = change(this.doc(projectId));
    const at = this.now().toISOString();
    // A changed map is written to the repository too, so it follows the code.
    const { path } = this.deps.project(projectId);
    return this.deps.store.save(syncMap({ ...next, updatedAt: at }, path, at));
  }

  /**
   * Clear Studio's data for a project. `code` drops the current-state map, the unit profiles and
   * the code's evidence; `all` starts the record over and deletes read sources' text too. Files in
   * the repository (the vision file, the legacy inventory) stay. 409 while Studio is working.
   */
  clear(projectId: string, what: "all" | "code"): StudioView {
    const busy =
      what === "code" ? this.isRunning(projectId, "codebase") : this.anyRunning(projectId, "");
    if (busy)
      throw conflict("Studio is working on this project; wait or cancel it first", "studio_busy");
    if (what === "all") {
      const was = this.doc(projectId);
      for (const s of was.sources)
        if (s.kind === "read") this.deps.sourceFiles?.remove(projectId, s.id);
      this.deps.sourceFiles?.removeAll(projectId);
      this.deps.store.removeWork(projectId);
      this.deps.store.forgetAnswers(projectId);
      const at = this.now().toISOString();
      this.deps.store.save(StudioDoc.parse({ projectId, createdAt: was.createdAt, updatedAt: at }));
      return this.view(projectId);
    }
    this.deps.store.forgetAnswers(projectId);
    this.update(projectId, (d) => ({
      ...d,
      outline: null,
      areaWork: [],
      codebase: null,
      appProfiles: [],
      codeEvidence: null,
      evidence: d.evidence.filter((e) => e.sourceId !== STUDIO_CODE_SOURCE),
    }));
    return this.view(projectId);
  }

  /** Keep what the person says the project is: new, improving, or modernising a current app. */
  setStart(projectId: string, start: StudioStart): StudioView {
    this.update(projectId, (d) => ({ ...d, start }));
    return this.view(projectId);
  }

  /** Dismiss findings (synthesis leaves them out) or restore them. */
  dismiss(projectId: string, req: DismissStudioFindingsRequest): StudioView {
    this.update(projectId, (d) => {
      const set = new Set(d.dismissed);
      for (const id of req.ids) {
        if (req.dismissed) set.add(id);
        else set.delete(id);
      }
      // Ids of findings that no longer exist drop out, so the list stays bounded.
      const live = new Set(d.evidence.map((e) => e.id));
      return { ...d, dismissed: [...set].filter((id) => live.has(id)) };
    });
    return this.view(projectId);
  }

  /** Delete Studio's files for a project that is being removed: working data and sources' text. */
  removeProjectFiles(projectId: string): void {
    this.deps.store.forgetAnswers(projectId);
    this.deps.store.removeWork(projectId);
    this.deps.sourceFiles?.removeAll(projectId);
  }

  view(projectId: string): StudioView {
    const doc = this.doc(projectId);
    this.gapTitles.maybeStart(projectId, doc);
    this.built.maybeStart(projectId, doc);
    this.matching.maybeStart(projectId, doc);
    this.scope.maybeStart(projectId, doc);
    this.home.maybeStart(projectId, doc);
    this.parity.settleStopped(projectId, doc);
    const { path, exists, goals, qualityBar, changedAt } = visionFile(this.deps.project(projectId));
    return {
      doc,
      vision: { path, exists, goals, qualityBar, changedAt },
      legacy: this.legacy.view(projectId, doc),
      progress: this.progress(projectId, doc),
      handoff: this.handoff(projectId),
      code: codeStatus(this.deps.project(projectId).path),
      storage: {
        record: this.deps.store.recordBytes(projectId),
        work: this.deps.store.workBytes(projectId),
        sources: this.deps.sourceFiles?.bytes(projectId) ?? 0,
      },
      usage: this.deps.usageTotals?.(projectId) ?? {
        total: STUDIO_NO_USAGE,
        month: STUDIO_NO_USAGE,
        models: [],
      },
    };
  }

  /** How far the project's analysis has got, for Home; null when it was never used. */
  overview(projectId: string): OverviewAnalysis | null {
    if (!this.enabled()) return null;
    const doc = this.doc(projectId);
    const project = this.deps.project(projectId);
    return studioSummary({
      doc,
      goals: visionFile(project).goals.length,
      hasCode: () => codeStatus(project.path).real,
      legacyMapped: () => this.legacy.view(projectId, doc).inventory.length > 0,
      working: this.anyRunning(projectId, ""),
    });
  }

  /** Where each handed story got to, read from GitHub and the factory. */
  private progress(projectId: string, doc: StudioDoc): Record<string, StudioStoryProgress> {
    return this.handoffWork.progress(projectId, doc);
  }

  /** Whether accepted stories can be handed to the factory now. */
  private handoff(projectId: string): StudioHandoff {
    return this.handoffWork.status(this.deps.project(projectId));
  }
}
