import {
  type DismissStudioFindingsRequest,
  PRODUCT_STUDIO_ENV,
  type Project,
  STUDIO_CODE_SOURCE,
  STUDIO_NO_USAGE,
  StudioDoc,
  type StudioEpic,
  type StudioHandoff,
  type StudioStoryProgress,
  type StudioUsage,
  type StudioView,
} from "@codefactory/contracts";
import { conflict, notFound } from "../errors";
import type { BriefFiles } from "../requirements/files";
import type { SourceReaders } from "../requirements/sources";
import type { CompleteUsage } from "../utility";
import { StudioBrainstorms } from "./brainstorm";
import { settleDuplicates } from "./change-dedupe";
import { codeStatus, StudioCodebaseWork, settleCodebase } from "./codebase";
import { StudioEvidenceWork, settleEvidence } from "./evidence";
import { settleFacts, settleUnreviewed } from "./facts";
import { StudioGapTitles } from "./gap-titles";
import { type StudioFactoryPort, StudioHandoffWork } from "./handoff";
import { StudioLegacy } from "./legacy";
import { StudioParityWork } from "./parity";
import { StudioReviewWork } from "./review";
import { StudioReworkWork, settleReworks } from "./review-rework";
import { StudioScans } from "./scans";
import { StudioSignals, settleSignals } from "./signals";
import { StudioSpecialists } from "./specialists";
import type { StudioStore } from "./store";
import { StudioStories } from "./stories";
import { StudioSynthesis } from "./synthesis";
import { StudioVision, visionFile } from "./vision";

/** True when the server runs with `CODEFACTORY_PRODUCT_STUDIO=1`. Read on every call. */
export function productStudioOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[PRODUCT_STUDIO_ENV] === "1";
}

/** A one-shot utility-model call (`UtilityService.complete`); null when no model answered. */
export type StudioComplete = (
  job: string,
  system: string,
  prompt: string,
  opts?: {
    timeoutMs?: number;
    /** Told why each agent gave no answer, so the failure can say so. */
    onFailure?: (reason: string) => void;
    /** Told the answering call's tokens and cost, when the provider reports them. */
    onUsage?: (usage: CompleteUsage) => void;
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
  usageTotals?: (projectId: string) => { total: StudioUsage; month: StudioUsage };
  /** Whether Product Studio is switched on; default: the environment variable. */
  enabled?: () => boolean;
  now?: () => Date;
  log?: (line: string) => void;
}

/**
 * Product Studio's records (one per project): reads, the view the UI shows, and writes. Every
 * call checks the switch first, so while it's off the routes answer 404 `studio_off` and nothing
 * is read or written.
 */
export class StudioService {
  readonly now: () => Date;
  /** Background jobs running in this process, by `projectId:job`. */
  private readonly running = new Set<string>();
  /** The vision file, drafted from a paragraph. */
  readonly vision: StudioVision = new StudioVision(this);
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
  /** The person's decisions on stories. */
  readonly stories: StudioStories = new StudioStories(this);
  /** Brainstorms on capabilities and epics, whose ideas become proposed stories. */
  readonly brainstorms: StudioBrainstorms = new StudioBrainstorms(this);
  /** The legacy app's modules, features, business rules and contracts. */
  readonly legacy: StudioLegacy = new StudioLegacy(this);
  readonly parity: StudioParityWork = new StudioParityWork(this);
  readonly gapTitles: StudioGapTitles = new StudioGapTitles(this);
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

  enabled(): boolean {
    return (this.deps.enabled ?? productStudioOn)();
  }

  /** Throws 404 `studio_off` while Product Studio is switched off. */
  assertOn(): void {
    if (!this.enabled()) throw notFound("Product Studio is switched off", "studio_off");
  }

  /** The project's record, or a new empty one (not saved until something changes). */
  doc(projectId: string): StudioDoc {
    this.assertOn();
    this.deps.project(projectId);
    const found = this.deps.store.find(projectId);
    if (found) return this.settleInterrupted(found);
    const at = this.now().toISOString();
    return StudioDoc.parse({ projectId, createdAt: at, updatedAt: at });
  }

  /**
   * A utility-model call for a project. Its tokens and cost go into the usage ledger as Studio's,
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
    const answer = this.deps.complete(job, system, prompt, {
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

  /**
   * A draft or scan left running by a server that stopped reads as failed, so it can be started
   * again (the record is corrected on its next save).
   */
  private settleInterrupted(doc: StudioDoc): StudioDoc {
    const at = this.now().toISOString();
    const why = "Code Factory stopped before this finished. Start it again.";
    let next = doc;
    const draft = doc.vision.draft;
    if (draft?.status === "drafting" && !this.isRunning(doc.projectId, "vision")) {
      next = {
        ...next,
        vision: { ...next.vision, draft: { ...draft, status: "failed", error: why } },
      };
    }
    const stuck = (targetId: string) => !this.isRunning(doc.projectId, `brainstorm:${targetId}`);
    if (
      doc.brainstorms.some(
        (b) => b.rounds.some((r) => r.status === "thinking") && stuck(b.target.id),
      )
    ) {
      next = {
        ...next,
        brainstorms: next.brainstorms.map((b) =>
          stuck(b.target.id)
            ? {
                ...b,
                rounds: b.rounds.map((r) =>
                  r.status === "thinking" ? { ...r, status: "failed", error: why } : r,
                ),
              }
            : b,
        ),
      };
    }
    const reviewing = (e: StudioEpic) =>
      e.review?.status === "reviewing" && !this.isRunning(doc.projectId, `review:${e.id}`);
    if (next.domains.some((d) => d.capabilities.some((c) => c.epics.some(reviewing)))) {
      next = {
        ...next,
        domains: next.domains.map((d) => ({
          ...d,
          capabilities: d.capabilities.map((c) => ({
            ...c,
            epics: c.epics.map((e) =>
              reviewing(e) && e.review
                ? { ...e, review: { ...e.review, status: "failed", error: why } }
                : e,
            ),
          })),
        })),
      };
    }
    const legacyStuck = (m: string) =>
      !this.isRunning(doc.projectId, `legacy:${m}`) && !this.isRunning(doc.projectId, "legacy:all");
    if (next.legacyScans.some((s) => s.status === "scanning" && legacyStuck(s.module))) {
      next = {
        ...next,
        legacyScans: next.legacyScans.map((s) =>
          s.status === "scanning" && legacyStuck(s.module)
            ? { ...s, status: "failed", error: why }
            : s,
        ),
      };
    }
    if (
      next.parity.some((p) => p.status === "checking") &&
      !this.isRunning(doc.projectId, "parity")
    ) {
      next = {
        ...next,
        parity: next.parity.map((p) =>
          p.status === "checking" ? { ...p, status: "failed", error: why, finishedAt: at } : p,
        ),
      };
    }
    const stuckRun = (s: StudioDoc["scans"][number]) =>
      s.status === "running" && !this.isRunning(doc.projectId, `scan:${s.id}`);
    if (doc.scans.some(stuckRun)) {
      next = {
        ...next,
        scans: next.scans.map((s) =>
          stuckRun(s)
            ? {
                ...s,
                status: "failed",
                error: `${why}${s.checkpoint ? " Resume carries on from the last step it finished." : ""}`,
                step: null,
                finishedAt: at,
              }
            : s,
        ),
      };
    }
    const running = (job: string) =>
      job === "scan" ? this.anyRunning(doc.projectId, "scan:") : this.isRunning(doc.projectId, job);
    return settleDuplicates(
      settleFacts(
        settleUnreviewed(
          settleReworks(
            settleCodebase(
              settleEvidence(settleSignals(next, running, why), running, why),
              running("codebase"),
              why,
            ),
            running,
          ),
        ),
      ),
    );
  }

  /** Change the record and save it whole; answers the saved record. */
  update(projectId: string, change: (doc: StudioDoc) => StudioDoc): StudioDoc {
    const next = change(this.doc(projectId));
    return this.deps.store.save({ ...next, updatedAt: this.now().toISOString() });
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
      const at = this.now().toISOString();
      this.deps.store.save(StudioDoc.parse({ projectId, createdAt: was.createdAt, updatedAt: at }));
      return this.view(projectId);
    }
    this.update(projectId, (d) => ({
      ...d,
      codebase: null,
      appProfiles: [],
      codeEvidence: null,
      evidence: d.evidence.filter((e) => e.sourceId !== STUDIO_CODE_SOURCE),
    }));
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
    this.deps.store.removeWork(projectId);
    this.deps.sourceFiles?.removeAll(projectId);
  }

  view(projectId: string): StudioView {
    const doc = this.doc(projectId);
    this.gapTitles.maybeStart(projectId, doc);
    const { path, exists, goals, qualityBar } = visionFile(this.deps.project(projectId));
    return {
      doc,
      vision: { path, exists, goals, qualityBar },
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
      },
    };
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
