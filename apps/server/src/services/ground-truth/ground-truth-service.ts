import {
  type ApplyGatesResponse,
  type AutonomyMode,
  diffFacts,
  type GroundTruth,
  type GroundTruthResponse,
  isFactoryMode,
  type Project,
  type ProjectFacts,
  proposeGates,
  type RawEventEnvelope,
} from "@codefactory/contracts";
import type { EventStore } from "../../events/store";
import { badRequest, conflict, errorMessage } from "../errors";
import type { Exec } from "../exec";
import type { ProjectService } from "../projects/project-service";
import { applyGates, currentCheckCommands } from "./apply";
import { scanProject, scanRef } from "./scan";
import type { GroundTruthStore } from "./store";

/** Folder of the survey's drafts: every draft whose slug starts with it is the survey's. */
export const SURVEY_SLUG_PREFIX = "ground-truth/";

/** How often projects with ground truth are checked for a new default-branch commit (10 min). */
export const RESCAN_EVERY_MS = 10 * 60 * 1000;

export interface GroundTruthDeps {
  store: GroundTruthStore;
  projects: Pick<ProjectService, "get" | "list">;
  events: Pick<EventStore, "subscribe" | "append">;
  exec: Exec;
  /** The drafts waiting in a project's drafts folder, by slug. */
  draftSlugs: (projectId: string) => string[];
  /** A project entered a factory mode for the first time since it had ground truth. */
  onEnteredFactory?: (projectId: string) => void;
  rescanEveryMs?: number;
  now?: () => Date;
  log?: (message: string) => void;
}

/**
 * A project's ground truth (§12.8): the scan, its proposal, what changed between scans, and the
 * two things a person can apply. Nothing here blocks the factory: scans run beside it, and a
 * failed scan is recorded and shown, never thrown at a caller that didn't ask for it.
 */
export class GroundTruthService {
  private readonly modes = new Map<string, AutonomyMode>();
  private readonly running = new Map<string, Promise<GroundTruth>>();
  private unsubscribe: (() => void) | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: GroundTruthDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /** Follow mode switches, check every project that has ground truth, then every 10 minutes. */
  start(): void {
    for (const p of this.deps.projects.list()) this.modes.set(p.id, p.autonomyMode);
    this.unsubscribe ??= this.deps.events.subscribe((events) => this.onEvents(events));
    void this.checkAll();
    const every = this.deps.rescanEveryMs ?? RESCAN_EVERY_MS;
    if (every > 0 && !this.timer) {
      this.timer = setInterval(() => void this.checkAll(), every);
      this.timer.unref?.();
    }
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Scan again every project that has ground truth, where its default branch moved. */
  async checkAll(): Promise<void> {
    for (const record of this.deps.store.all()) {
      try {
        const project = this.deps.projects.get(record.projectId);
        if (project.archivedAt) continue;
        await this.scan(project.id, { onlyIfMoved: true });
      } catch (error) {
        this.deps.log?.(`ground truth: check ${record.projectId}: ${errorMessage(error)}`);
      }
    }
  }

  private onEvents(events: RawEventEnvelope[]): void {
    for (const e of events) {
      if (e.type !== "project.updated" && e.type !== "project.created") continue;
      const { project } = e.payload as { project: Project };
      const before = this.modes.get(project.id);
      this.modes.set(project.id, project.autonomyMode);
      if (e.type !== "project.updated" || before === undefined) continue;
      if (isFactoryMode(before) || !isFactoryMode(project.autonomyMode)) continue;
      // Into a factory mode: scan, then let the survey decide whether this is the first time.
      void this.scan(project.id)
        .catch(() => undefined)
        .then(() => this.deps.onEnteredFactory?.(project.id));
    }
  }

  /** What the page shows. A project never scanned is scanned first. */
  async view(projectId: string): Promise<GroundTruthResponse> {
    const project = this.deps.projects.get(projectId);
    let gt = this.deps.store.find(projectId);
    if (!gt?.facts && !gt?.scanError) gt = await this.scan(projectId);
    gt ??= this.deps.store.get(projectId);
    return {
      groundTruth: gt,
      waitingDrafts: this.waitingDrafts(projectId),
      currentChecks: currentCheckCommands(project.path),
      currentProtectedPaths: project.factoryLimits?.protectedPaths ?? [],
    };
  }

  /** The survey's drafts still waiting for a person. */
  waitingDrafts(projectId: string): string[] {
    try {
      return this.deps.draftSlugs(projectId).filter((s) => s.startsWith(SURVEY_SLUG_PREFIX));
    } catch (error) {
      this.deps.log?.(`ground truth: drafts of ${projectId}: ${errorMessage(error)}`);
      return [];
    }
  }

  /**
   * Scan the project, one scan at a time per project. With `onlyIfMoved`, a git project whose
   * default branch is still at the commit last scanned isn't listed at all. A scan that reads
   * the same files as before saves nothing.
   */
  scan(projectId: string, opts: { onlyIfMoved?: boolean } = {}): Promise<GroundTruth> {
    const inFlight = this.running.get(projectId);
    if (inFlight) return inFlight;
    const run = this.doScan(projectId, opts).finally(() => this.running.delete(projectId));
    this.running.set(projectId, run);
    return run;
  }

  private async doScan(projectId: string, opts: { onlyIfMoved?: boolean }): Promise<GroundTruth> {
    const project = this.deps.projects.get(projectId);
    const prev = this.deps.store.get(projectId);
    try {
      if (opts.onlyIfMoved && prev.facts?.ref.kind === "commit") {
        const at = await scanRef(this.deps.exec, project.path, project.defaultBranch);
        if (at?.ref.sha === prev.facts.ref.sha) return prev;
      }
      const { facts, fingerprint } = await scanProject({
        exec: this.deps.exec,
        path: project.path,
        defaultBranch: project.defaultBranch,
      });
      if (prev.facts && prev.fingerprint === fingerprint && !prev.scanError) return prev;
      const at = this.now().toISOString();
      const lines = prev.facts ? diffFacts(prev.facts, facts) : [];
      const changes =
        prev.facts && lines.length > 0
          ? { at, from: shaOf(prev.facts), to: shaOf(facts), changes: lines.slice(0, 200) }
          : prev.changes;
      return this.deps.store.update(projectId, (gt) => ({
        ...gt,
        facts,
        proposal: proposeGates(facts),
        fingerprint,
        scannedAt: at,
        scanError: null,
        changes,
      }));
    } catch (error) {
      this.deps.log?.(`ground truth: scan ${projectId}: ${errorMessage(error)}`);
      return this.deps.store.update(projectId, (gt) => ({
        ...gt,
        scanError: errorMessage(error).slice(0, 2000),
      }));
    }
  }

  /**
   * Write the chosen proposed gates into the project's `.codefactory/project.json`, at a
   * person's request. Only gates of the current proposal can be chosen.
   */
  applyGates(projectId: string, gateIds: readonly string[]): ApplyGatesResponse {
    const project = this.deps.projects.get(projectId);
    const gt = this.deps.store.get(projectId);
    const chosen = gateIds.map((id) => {
      const gate = gt.proposal.gates.find((g) => g.id === id);
      if (!gate) throw badRequest(`No proposed gate ${id}: scan again`, "gate_not_proposed");
      return gate;
    });
    if (!project.path) throw conflict("The project has no folder", "project_no_folder");
    const result = applyGates(project.path, chosen);
    if (result.added.length > 0) {
      const at = this.now().toISOString();
      this.deps.store.update(projectId, (current) => ({
        ...current,
        applied: {
          ...current.applied,
          gates: {
            at,
            commands: [
              ...new Set([
                ...(current.applied.gates?.commands ?? []),
                ...result.added.map((c) => c.command),
              ]),
            ],
          },
        },
      }));
    }
    return result;
  }

  /**
   * Add globs to the project's protected paths (§5.8), at a person's request: a change to them
   * then comes to a person in the factory modes.
   */
  applyProtectedPaths(
    projectId: string,
    globs: readonly string[],
  ): GroundTruthResponse["currentProtectedPaths"] {
    const project = this.deps.projects.get(projectId);
    const limits = project.factoryLimits;
    const current = limits.protectedPaths ?? [];
    const next = [...new Set([...current, ...globs])];
    if (next.length !== current.length) {
      const at = this.now().toISOString();
      this.deps.events.append([
        {
          type: "project.updated",
          sessionId: null,
          payload: {
            project: {
              ...project,
              factoryLimits: { ...limits, protectedPaths: next },
              updatedAt: at,
            },
          },
        },
      ]);
      this.deps.store.update(projectId, (gt) => ({
        ...gt,
        applied: {
          ...gt.applied,
          protectedPaths: {
            at,
            globs: [...new Set([...(gt.applied.protectedPaths?.globs ?? []), ...globs])],
          },
        },
      }));
    }
    return next;
  }
}

function shaOf(facts: ProjectFacts): string | null {
  return facts.ref.kind === "commit" ? facts.ref.sha : null;
}
