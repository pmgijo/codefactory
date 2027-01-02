import {
  addStudioUsage,
  STUDIO_DEBATE_TURNS_KEPT,
  type StudioArea,
  type StudioDebateTurn,
  type StudioScan,
  type StudioUsage,
} from "@codefactory/contracts";
import type { DebateLog } from "./debate";
import { focusInventory } from "./focus-filter";
import { readInventory } from "./legacy-files";
import type { StudioService } from "./studio-service";
import type { RunHandle } from "./synth-check";

/** A gap analysis's record: its steps, debate, usage and checkpoint, saved as the run goes. */
export abstract class StudioRunRecord {
  constructor(protected readonly studio: StudioService) {}

  /** The area a run is for, or null for the whole product. */
  protected area(projectId: string, runId: string): StudioArea | null {
    const doc = this.studio.doc(projectId);
    const id = doc.scans.find((s) => s.id === runId)?.areaId;
    return doc.areas.find((a) => a.id === id) ?? null;
  }

  /** The old app's features, only those in the project's focus (and the shared ones). */
  protected inventory(projectId: string) {
    return focusInventory(
      this.studio.doc(projectId),
      readInventory(this.studio.deps.project(projectId).path),
    );
  }

  /** What the code check needs of a run: its steps, edits and checkpoint. */
  protected handle(projectId: string, runId: string): RunHandle {
    return {
      projectId,
      runId,
      edit: (change) => this.edit(projectId, runId, change),
      step: (line) => this.step(projectId, runId, line),
      stillRunning: () => this.stillRunning(projectId, runId),
      checkpoint: () => this.checkpoint(projectId, runId),
    };
  }

  protected stillRunning(projectId: string, runId: string): boolean {
    return this.studio.doc(projectId).scans.some((s) => s.id === runId && s.status === "running");
  }

  protected checkpoint(projectId: string, runId: string) {
    return this.studio.doc(projectId).scans.find((s) => s.id === runId)?.checkpoint ?? null;
  }

  /** Where a run's debate turns and usage go. */
  protected log(projectId: string, runId: string): DebateLog {
    return {
      turn: (given: StudioDebateTurn) =>
        this.edit(projectId, runId, (s) => {
          const turn = given.status === "running" ? given : { ...given, endedAt: this.at() };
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

  protected edit(projectId: string, runId: string, change: (s: StudioScan) => StudioScan) {
    this.studio.update(projectId, (d) => {
      const run = d.scans.find((s) => s.id === runId);
      if (run?.status !== "running") return d;
      return { ...d, scans: d.scans.map((s) => (s.id === runId ? change(s) : s)) };
    });
  }

  protected patch(projectId: string, runId: string, fields: Partial<StudioScan>) {
    this.edit(projectId, runId, (s) => ({ ...s, ...fields }));
  }

  /** The step's line; its start is kept while only the count in it moves on. */
  protected step(projectId: string, runId: string, step: string) {
    const same = (was: string | null) => was?.replace(/\d+/g, "#") === step.replace(/\d+/g, "#");
    this.edit(projectId, runId, (s) => ({
      ...s,
      step,
      stepAt: same(s.step) && s.stepAt ? s.stepAt : this.at(),
    }));
  }

  protected fail(projectId: string, runId: string, error: string) {
    this.patch(projectId, runId, { status: "failed", error, step: null, finishedAt: this.at() });
  }

  protected at(): string {
    return this.studio.now().toISOString();
  }
}
