import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  type AgentEvent,
  agentEventToNewEvent,
  type ContextImport,
  ContextImportRequest,
  type ContextImportRequestInit,
  type ErrorInfo,
  isActiveSession,
  type ProviderInfo,
  type Session,
  type StartSessionRequest,
  type StartSessionResponse,
} from "@codefactory/contracts";
import { EventStore } from "../../src/events/store";
import { ContextDrafts } from "../../src/services/context/drafts";
import type { ProviderReadiness } from "../../src/services/context/import/context";
import { ImportFiles } from "../../src/services/context/import/files";
import { ContextImportService } from "../../src/services/context/import/import-service";
import type { ReadPage } from "../../src/services/context/import/page-reader";
import { stageWorkKey } from "../../src/services/context/import/sessions";
import { type SlotRef, slotSession } from "../../src/services/context/import/steps";
import { ContextImportStore } from "../../src/services/context/import/store";
import { ServiceError } from "../../src/services/errors";
import type { LedgerTurn } from "../../src/services/factory/item-cost";
import { InboxService } from "../../src/services/inbox-service";
import { SessionRepo } from "../../src/services/sessions/repo";
import { sampleSession } from "../helpers";
import { type ContextEnv, createContextEnv } from "./context-env";

/**
 * A site import (§12.7) over a real SQLite database, event log and project folder, with a
 * scripted session service: sessions are rows the test moves through statuses, and the stage
 * tools are called as their agents would. No runner and no providers: the pipeline's
 * transitions, limits and recovery are what is under test. The loop is driven by hand (`tick`).
 */
export interface ImportEnv extends ContextEnv {
  store: EventStore;
  sessions: SessionRepo;
  inbox: InboxService;
  drafts: ContextDrafts;
  files: ImportFiles;
  /** The stored imports, for tests that put one in a state a crash would leave. */
  importStore: ContextImportStore;
  imports: ContextImportService;
  /** Start requests the import made, in order. */
  starts: StartSessionRequest[];
  /** Messages sent to sessions. */
  messages: Array<{ sessionId: string; text: string }>;
  stopped: string[];
  archived: string[];
  /** The providers the runner offers. */
  providers: ProviderInfo[];
  /** Providers that can't take work now, with what the person is told. */
  notReady: Record<string, string>;
  /** The provider settings name for the project (null: Auto). */
  configured: string | null;
  /** Refuse read-only starts, as a provider that can't enforce it does. */
  refuseReadOnly: boolean;
  /** What the collector's browser shows now. */
  page: ReadPage;
  ledger: LedgerTurn[];
  /** Shift of the import's clock against the process clock. */
  clock: { offsetMs: number };
  /** Start an import of `IMPORT_URL` and run its first step. */
  begin: (over?: Partial<ContextImportRequestInit>) => Promise<ContextImport>;
  /** The import as stored now. */
  get: (importId: string) => ContextImport;
  /** The newest session started for a slot. */
  sessionOf: (importId: string, ref: SlotRef) => Session;
  /** The session's turn ended: one more turn in its transcript, then idle (or failed). */
  endTurn: (sessionId: string, failure?: ErrorInfo) => void;
  /** Record spend of a session in the ledger. */
  spendOn: (sessionId: string, usd: number, tokens?: number) => void;
  /** Open `url` in the collector's browser and save it, as the collector does. */
  save: (sessionId: string, url: string, text: string, title?: string) => Promise<string>;
  /** Recreate the service over the same database and files (a server restart). */
  restart: () => ContextImportService;
}

export const IMPORT_URL = "https://policies.example/aml/";

/** A provider as the runner lists it; `mcp` false: its sessions get no CodeFactory tools. */
export function importProvider(id: string, mcp = true): ProviderInfo {
  return {
    id,
    displayName: id,
    capabilities: { mcp, readOnly: true },
    models: [],
  } as unknown as ProviderInfo;
}

export function createImportEnv(): ImportEnv {
  const base = createContextEnv();
  const store = new EventStore(base.db.db);
  const sessions = new SessionRepo(base.db.db, store);
  const inbox = new InboxService(base.db.db, store, () => async () => {});
  const files = new ImportFiles(join(base.dir, "context-imports"));
  const env = {
    ...base,
    store,
    sessions,
    inbox,
    files,
    starts: [],
    messages: [],
    stopped: [],
    archived: [],
    providers: [importProvider("alpha")],
    notReady: {},
    configured: null,
    refuseReadOnly: false,
    page: { url: IMPORT_URL, title: "AML", text: "", truncated: false },
    ledger: [],
    clock: { offsetMs: 0 },
  } as unknown as ImportEnv;
  const now = () => new Date(Date.now() + env.clock.offsetMs);

  const scripted = {
    start: async (req: StartSessionRequest): Promise<StartSessionResponse> => {
      env.starts.push(req);
      if (env.refuseReadOnly && req.autonomy === "read_only") {
        throw new ServiceError(400, "read_only_unsupported", "cannot run read-only");
      }
      // The same work is running already: the conflict check answers with it (§8.4).
      const live = sessions.list({ projectId: "p1", workKey: req.workKey }).find(isActiveSession);
      if (live) return { status: "conflict", existing: [{ sessionId: live.id }] } as never;
      const session: Session = {
        ...sampleSession,
        id: randomUUID(),
        projectId: "p1",
        startedBy: req.startedBy,
        purpose: req.purpose ?? "work",
        workKey: req.workKey ?? "request:work",
        scope: { projectId: "p1" },
        provider: req.provider && req.provider !== "auto" ? req.provider : "alpha",
        autonomy: req.autonomy ?? "auto",
        status: "running",
        cwd: env.repo,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sessions.create(session, {
        workspaceMode: "repo_root",
        workspaceFallback: null,
        forced: null,
        queuedBehind: [],
      });
      return { status: "started", sessionId: session.id };
    },
    send: async (sessionId: string, req: { input: { text: string } }) => {
      env.messages.push({ sessionId, text: req.input.text });
      sessions.update(sessionId, (s) => ({ ...s, status: "running" }));
      return { status: "sent" };
    },
    stop: async (sessionId: string) => {
      env.stopped.push(sessionId);
      return sessions.update(sessionId, (s) => ({ ...s, status: "stopped" }));
    },
  };

  env.drafts = new ContextDrafts({
    projects: { get: () => ({ id: "p1", path: env.repo }) as never },
    library: env.context,
    checks: (projectId) => env.imports.draftChecks(projectId),
    onDecided: (projectId, slug, decision) => env.imports.draftDecided(projectId, slug, decision),
  });
  env.importStore = new ContextImportStore(base.db.db, store);
  const build = () =>
    new ContextImportService({
      store: new ContextImportStore(base.db.db, store),
      files,
      repo: sessions,
      sessions: scripted,
      turnsOf: (ids) => env.ledger.filter((t) => ids.has(t.sessionId)),
      inbox,
      drafts: env.drafts,
      librarySlugs: () => env.context.docs("p1").map((d) => d.slug),
      readPage: async () => env.page,
      providers: () => env.providers,
      configuredProvider: () => env.configured,
      providerReady: async (id): Promise<ProviderReadiness> => {
        const message = env.notReady[id];
        return message ? { runnable: false, message } : { runnable: true, message: null };
      },
      archive: async (id) => {
        env.archived.push(id);
        sessions.update(id, (s) => ({ ...s, archivedAt: new Date().toISOString() }));
      },
      subscribe: (listener) => store.subscribe(listener),
      assertProject: (projectId) => {
        if (projectId !== "p1") throw new ServiceError(404, "project_not_found", "No project");
      },
      now,
      options: { autoTick: false },
    });
  env.imports = build();
  env.restart = () => {
    env.imports.stop();
    env.imports = build();
    return env.imports;
  };

  env.get = (importId) => env.imports.view("p1", importId).import;
  env.begin = async (over = {}) => {
    const request = ContextImportRequest.parse({ url: IMPORT_URL, maxPages: 5, ...over });
    const started = await env.imports.begin("p1", request);
    await env.imports.tick(started.importId);
    return env.get(started.importId);
  };
  env.sessionOf = (importId, ref) => {
    // The one the import names for the slot; before it names one, the only one started for it.
    const named = slotSession(env.get(importId), ref);
    const found = named
      ? sessions.find(named)?.session
      : sessions.list({ projectId: "p1", workKey: stageWorkKey(importId, ref) })[0];
    if (!found) throw new Error(`No session for ${stageWorkKey(importId, ref)}`);
    return found;
  };
  env.endTurn = (sessionId, failure) => {
    const before = sessions.get(sessionId);
    const threadId = before.rootThreadId ?? `t-${sessionId}`;
    const turnId = `u-${randomUUID()}`;
    const end: AgentEvent = failure
      ? { type: "turn.failed", threadId, turnId, error: failure }
      : { type: "turn.completed", threadId, turnId };
    const events: AgentEvent[] = [
      ...(before.rootThreadId
        ? []
        : [{ type: "thread.started" as const, thread: { id: threadId } }]),
      { type: "turn.started", threadId, turnId },
      end,
    ];
    store.append(events.map((e) => agentEventToNewEvent(sessionId, e)));
    sessions.update(sessionId, (s) => ({ ...s, status: failure ? "failed" : "idle" }));
  };
  env.spendOn = (sessionId, usd, tokens = Math.round(usd * 100_000)) => {
    env.ledger.push({
      sessionId,
      provider: "alpha",
      ts: new Date().toISOString(),
      inputTokens: tokens,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: usd,
      costSource: "estimated",
    });
  };
  env.save = (sessionId, url, text, title = "Page") => {
    env.page = { url, title, text, truncated: false };
    return env.imports.savePage(sessionId);
  };
  const closeBase = base.close;
  env.close = async () => {
    env.imports.stop();
    await closeBase();
  };
  return env;
}
