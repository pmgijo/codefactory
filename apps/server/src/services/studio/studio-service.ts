import {
  PRODUCT_STUDIO_ENV,
  type Project,
  StudioDoc,
  type StudioHandoff,
  type StudioStoryProgress,
  type StudioView,
} from "@codefactory/contracts";
import { notFound } from "../errors";
import type { StudioStore } from "./store";

/** True when the server runs with `CODEFACTORY_PRODUCT_STUDIO=1`. Read on every call. */
export function productStudioOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[PRODUCT_STUDIO_ENV] === "1";
}

export interface StudioDeps {
  store: StudioStore;
  project: (projectId: string) => Project;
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

  constructor(readonly deps: StudioDeps) {
    this.now = deps.now ?? (() => new Date());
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
    if (found) return found;
    const at = this.now().toISOString();
    return StudioDoc.parse({ projectId, createdAt: at, updatedAt: at });
  }

  /** Change the record and save it whole; answers the saved record. */
  update(projectId: string, change: (doc: StudioDoc) => StudioDoc): StudioDoc {
    const next = change(this.doc(projectId));
    return this.deps.store.save({ ...next, updatedAt: this.now().toISOString() });
  }

  view(projectId: string): StudioView {
    const doc = this.doc(projectId);
    return { doc, progress: this.progress(projectId, doc), handoff: this.handoff(projectId) };
  }

  /** Where each handed story got to; filled in by the hand-off (none yet). */
  protected progress(_projectId: string, _doc: StudioDoc): Record<string, StudioStoryProgress> {
    return {};
  }

  /** Whether accepted stories can be handed to the factory now. */
  protected handoff(projectId: string): StudioHandoff {
    const project = this.deps.project(projectId);
    if (project.kind !== "github") {
      return {
        ready: false,
        reason:
          "Hand-off raises GitHub issues for the factory, and this project has no GitHub remote",
        note: null,
      };
    }
    return { ready: true, reason: null, note: null };
  }
}
