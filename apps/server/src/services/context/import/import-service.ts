import { randomUUID } from "node:crypto";
import {
  type ContextDraftCheck,
  type ContextImport,
  type ContextImportCheckSubmission,
  type ContextImportDraftInput,
  type ContextImportList,
  type ContextImportPlan,
  type ContextImportRequest,
  type ContextImportResponse,
  type ContextImportRole,
  type ContextImportView,
  isActiveImportState,
  type RawEventEnvelope,
  type ResumeContextImportRequest,
  type Session,
} from "@codefactory/contracts";
import { badRequest, conflict, errorMessage, forbidden, notFound } from "../../errors";
import { type ImportContext, mutate } from "./context";
import { draftDecided, resume, retryTopic } from "./control";
import { haltImport, runImportTick } from "./loop";
import { importIdOfWorkKey, isImportSession, roleOfWorkKey } from "./sessions";
import { submitCheck, submitDraft, submitPlan } from "./stage-results";
import { readDraft, readPages, savePage, stageRole } from "./stage-tools";
import { importHost, newImport } from "./steps";
import { importList, importView, refreshInbox, STOPPED_BY_YOU } from "./view";

export interface ContextImportOptions {
  /** Interval of the background check of every running import (default 30 s). */
  tickMs?: number;
  /** Run the loop in the background (default true; tests drive `tick` by hand). */
  autoTick?: boolean;
}

export type ContextImportServiceDeps = ImportContext & {
  /** Committed events: a change to one of an import's sessions moves that import on. */
  subscribe: (listener: (events: RawEventEnvelope[]) => void) => () => void;
  /** Whether the project exists; throws the service's not-found error otherwise. */
  assertProject: (projectId: string) => void;
  options?: ContextImportOptions;
};

/**
 * Site imports of the context library (§12.7): a staged pipeline that server code drives, one
 * agent session per piece of work. Collect, plan, write, check, then a person reviews. Its
 * state is the stored import (events and a projection), so a restart carries on where it was.
 */
export class ContextImportService {
  private readonly ctx: ImportContext;
  /** Per import, the steps queued for it: one at a time, so two never overwrite each other. */
  private readonly chains = new Map<string, Promise<unknown>>();
  /** Per import, the tick waiting for its turn (callers meanwhile share it). */
  private readonly queued = new Map<string, Promise<void>>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private interval: NodeJS.Timeout | undefined;
  private resumeTimer: NodeJS.Timeout | undefined;
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly deps: ContextImportServiceDeps) {
    this.ctx = deps;
  }

  start(): void {
    this.unsubscribe ??= this.deps.subscribe((events) => this.onEvents(events));
    if (this.deps.options?.autoTick === false) return;
    this.interval ??= setInterval(() => void this.tickAll(), this.deps.options?.tickMs ?? 30_000);
    this.interval.unref?.();
    // Carry on the imports that were under way before a restart.
    this.resumeTimer ??= setTimeout(() => {
      this.resumeTimer = undefined;
      void this.tickAll();
    }, 1_500);
    this.resumeTimer.unref?.();
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.interval) clearInterval(this.interval);
    this.interval = undefined;
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    this.resumeTimer = undefined;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  private serialize<T>(importId: string, what: string, run: () => Promise<T> | T): Promise<T> {
    const prev = this.chains.get(importId) ?? Promise.resolve(undefined);
    const next = prev.catch(() => undefined).then(run);
    this.chains.set(importId, next);
    void next
      .catch((error: unknown) =>
        this.deps.log?.(`context import ${importId}: ${what}: ${errorMessage(error)}`),
      )
      .finally(() => {
        if (this.chains.get(importId) === next) this.chains.delete(importId);
      });
    return next;
  }

  /** Run one step of an import. Calls made while a tick waits for its turn share that tick. */
  tick(importId: string): Promise<void> {
    const waiting = this.queued.get(importId);
    if (waiting) return waiting;
    const next = this.serialize(importId, "tick", () => {
      this.queued.delete(importId);
      return runImportTick(this.ctx, importId);
    });
    this.queued.set(importId, next);
    return next;
  }

  /** One step of every import still under way. */
  async tickAll(): Promise<void> {
    let active: ContextImport[];
    try {
      active = this.ctx.store.active();
    } catch (error) {
      // Stopping: the database may already be closed.
      this.deps.log?.(`context import: listing imports: ${errorMessage(error)}`);
      return;
    }
    for (const imp of active) await this.tick(imp.id).catch(() => undefined);
  }

  /** Schedule a step soon (debounced), after something of the import changed. */
  private soon(importId: string, delayMs = 400): void {
    if (this.deps.options?.autoTick === false || this.timers.has(importId)) return;
    const t = setTimeout(() => {
      this.timers.delete(importId);
      void this.tick(importId).catch(() => undefined);
    }, delayMs);
    t.unref?.();
    this.timers.set(importId, t);
  }

  private onEvents(events: RawEventEnvelope[]): void {
    for (const e of events) {
      if (e.type !== "session.updated") continue;
      const { session } = e.payload as { session: Session };
      const importId = session.role === "agent" ? importIdOfWorkKey(session.workKey) : null;
      if (importId) this.soon(importId);
    }
  }

  // ------------------------------------------------------------ what a person does

  /**
   * The provider an import runs on: the one settings name for the project, else the first the
   * runner offers that can run it. It must give its sessions CodeFactory's tools
   * (`capabilities.mcp`): without them a session can neither read the site nor hand anything in.
   * Refused with the reason when none can, so an import never starts only to fail.
   */
  private async pickProvider(projectId: string): Promise<string> {
    const offered = this.ctx.providers();
    const capable = offered.filter((p) => p.capabilities.mcp);
    const configured = this.ctx.configuredProvider(projectId);
    const named = configured ? offered.find((p) => p.id === configured) : undefined;
    if (named && !named.capabilities.mcp) {
      throw badRequest(
        `${named.displayName} can't run an import: its sessions don't get CodeFactory's tools. Choose another provider for this project.`,
        "context_import_provider_unsupported",
      );
    }
    const candidates = named ? [named] : capable;
    const reasons: string[] = [];
    for (const provider of candidates) {
      const ready = await this.ctx.providerReady(provider.id);
      if (ready.runnable) return provider.id;
      reasons.push(ready.message ?? `${provider.displayName} can't take new work`);
    }
    const why =
      reasons.join("; ") || "none of the providers gives its sessions CodeFactory's tools";
    throw conflict(`No provider can run the import: ${why}`, "context_import_no_provider");
  }

  /** Start an import of a site, or name the one of the same site that hasn't finished. */
  async begin(projectId: string, request: ContextImportRequest): Promise<ContextImportResponse> {
    this.deps.assertProject(projectId);
    const host = importHost(request.url);
    const existing = this.ctx.store.unfinished(projectId, host);
    if (existing) return { status: "already_running", importId: existing.id };
    const provider = await this.pickProvider(projectId);
    // Looked up again: another request for the same site may have started while detecting.
    const raced = this.ctx.store.unfinished(projectId, host);
    if (raced) return { status: "already_running", importId: raced.id };
    const imp = this.ctx.store.save(
      newImport({ id: randomUUID(), projectId, request, provider, now: this.ctx.now() }),
    );
    void this.tick(imp.id).catch(() => undefined);
    return { status: "started", importId: imp.id };
  }

  private need(projectId: string, importId: string): ContextImport {
    this.deps.assertProject(projectId);
    const imp = this.ctx.store.find(importId);
    if (!imp || imp.projectId !== projectId) {
      throw notFound(`No context import ${importId}`, "context_import_not_found");
    }
    return imp;
  }

  list(projectId: string): ContextImportList {
    this.deps.assertProject(projectId);
    return importList(this.ctx, projectId);
  }

  view(projectId: string, importId: string): ContextImportView {
    return importView(this.ctx, this.need(projectId, importId));
  }

  /** A person stops the import: its sessions stop, and it waits until it is resumed. */
  async stopImport(projectId: string, importId: string): Promise<ContextImportView> {
    this.need(projectId, importId);
    await this.serialize(importId, "stop", () =>
      haltImport(this.ctx, importId, "stopped", STOPPED_BY_YOU),
    );
    return this.view(projectId, importId);
  }

  /** Carry on a stopped or failed import from the stage it was at. */
  async resumeImport(
    projectId: string,
    importId: string,
    req: ResumeContextImportRequest,
  ): Promise<ContextImportView> {
    const imp = this.need(projectId, importId);
    if (imp.state !== "stopped" && imp.state !== "failed") {
      throw conflict("The import isn't stopped", "context_import_not_stopped");
    }
    // Chosen again from the settings as they are now: the person may have changed the provider
    // (or signed in) because of how it stopped. Refused with the reason when none can run it.
    const provider = await this.pickProvider(projectId);
    await this.serialize(importId, "resume", () => {
      const next = mutate(this.ctx, importId, (c) => {
        const resumed = resume(c, req.budget, this.ctx.now());
        return resumed === c ? c : { ...resumed, provider };
      });
      if (next) refreshInbox(this.ctx, next);
    });
    await this.tick(importId).catch(() => undefined);
    return this.view(projectId, importId);
  }

  /** Put a failed topic back to work. */
  async retry(projectId: string, importId: string, topicId: string): Promise<ContextImportView> {
    const imp = this.need(projectId, importId);
    if (imp.topics.find((t) => t.id === topicId)?.stage !== "failed") {
      throw conflict("That topic didn't fail", "context_import_topic_not_failed");
    }
    if (imp.state === "stopped" || imp.state === "failed") {
      throw conflict("Resume the import first", "context_import_not_running");
    }
    await this.serialize(importId, "retry", () => {
      const hasDraft = this.ctx.files.readDraft(importId, topicId) !== null;
      const next = mutate(this.ctx, importId, (c) =>
        retryTopic(c, topicId, hasDraft, this.ctx.now()),
      );
      if (next) refreshInbox(this.ctx, next);
    });
    await this.tick(importId).catch(() => undefined);
    return this.view(projectId, importId);
  }

  // ------------------------------------------------------------ drafts under review

  /**
   * The check of each of the project's drafts an import handed to review, by slug (the newest
   * import's when two wrote the same slug).
   */
  draftChecks(projectId: string): Map<string, ContextDraftCheck> {
    const checks = new Map<string, ContextDraftCheck>();
    // Oldest first, so a newer import's check replaces an older one's.
    for (const imp of this.ctx.store.list(projectId).reverse()) {
      for (const t of imp.topics) {
        if (t.stage === "review" && t.decision === null && t.check) checks.set(t.slug, t.check);
      }
    }
    return checks;
  }

  /** A person approved or rejected a draft: the import that wrote it records it. */
  draftDecided(projectId: string, slug: string, decision: "approved" | "rejected"): void {
    const owner = this.ctx.store
      .list(projectId)
      .find((imp) =>
        imp.topics.some((t) => t.slug === slug && t.stage === "review" && t.decision === null),
      );
    if (!owner) return;
    const next = mutate(this.ctx, owner.id, (c) => draftDecided(c, slug, decision, this.ctx.now()));
    if (next) refreshInbox(this.ctx, next);
  }

  // ------------------------------------------------------------ the stage sessions' tools

  /** Whether a session's work key is an import's, whatever became of its work. */
  isImportSession(sessionId: string): boolean {
    const session = this.ctx.repo.find(sessionId)?.session;
    return session !== undefined && isImportSession(session);
  }

  /**
   * The stage a session was started for, which decides the tools it is listed: fixed for the
   * session's life (agents list their tools once). Null for any other session, and for one whose
   * work key names no import of its project. Whether a call is accepted is decided again when
   * it is made, from the work the session holds then (`stage-tools.ts`).
   */
  roleOf(sessionId: string): ContextImportRole | null {
    const session = this.ctx.repo.find(sessionId)?.session;
    if (!session || !isImportSession(session)) return null;
    const imp = this.ctx.store.find(importIdOfWorkKey(session.workKey) ?? "");
    return imp?.projectId === session.projectId ? roleOfWorkKey(session.workKey) : null;
  }

  /**
   * Refuse a page outside the import's site to its collector, which reads pages nobody vetted and
   * can read the project: a page must not be able to send it elsewhere with what it read. Other
   * sessions navigate as they like. (A link the page itself follows isn't seen here; such a page
   * can't be saved, since `import_save_page` checks where the browser is.)
   */
  assertMayNavigate(sessionId: string, url: string): void {
    const session = this.ctx.repo.find(sessionId)?.session;
    if (!session || !isImportSession(session)) return;
    const held = stageRole(this.ctx, sessionId);
    if (held?.role !== "collector") {
      throw forbidden("This session has no browser", "context_import_not_yours");
    }
    const origin = new URL(held.import.request.url).origin;
    let target: URL | null = null;
    for (const candidate of [url, `http://${url}`]) {
      try {
        target = new URL(candidate);
        break;
      } catch {
        // Not an address in this form: try the next.
      }
    }
    if (!target || target.origin !== origin) {
      throw forbidden(
        `Stay on ${origin}: ${url.slice(0, 200)} is another site and isn't part of this import`,
        "context_import_other_site",
      );
    }
  }

  /** A stage tool's call: after the steps already queued for its import, then the next step. */
  private async stage<T>(sessionId: string, what: string, run: () => Promise<T> | T): Promise<T> {
    const session = this.ctx.repo.find(sessionId)?.session;
    const importId = session ? importIdOfWorkKey(session.workKey) : null;
    if (!importId) throw badRequest("Not a context import session", "context_import_not_yours");
    const result = await this.serialize(importId, what, run);
    const imp = this.ctx.store.find(importId);
    if (imp && isActiveImportState(imp.state)) this.soon(importId, 50);
    else if (imp) refreshInbox(this.ctx, imp);
    return result;
  }

  savePage(sessionId: string): Promise<string> {
    return this.stage(sessionId, "save page", () => savePage(this.ctx, sessionId));
  }

  readPages(sessionId: string, input: { id?: string; part?: number }): string {
    return readPages(this.ctx, sessionId, input);
  }

  readDraft(sessionId: string): string {
    return readDraft(this.ctx, sessionId);
  }

  submitPlan(sessionId: string, plan: ContextImportPlan): Promise<string> {
    return this.stage(sessionId, "plan", () => submitPlan(this.ctx, sessionId, plan));
  }

  submitDraft(sessionId: string, draft: ContextImportDraftInput): Promise<string> {
    return this.stage(sessionId, "draft", () => submitDraft(this.ctx, sessionId, draft));
  }

  submitCheck(sessionId: string, check: ContextImportCheckSubmission): Promise<string> {
    return this.stage(sessionId, "check", () => submitCheck(this.ctx, sessionId, check));
  }
}
