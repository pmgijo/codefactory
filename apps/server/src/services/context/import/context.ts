import type {
  ContextImport,
  ContextImportRole,
  InboxItem,
  ProviderInfo,
  Session,
  StartSessionRequest,
  StartSessionResponse,
} from "@codefactory/contracts";
import type { LedgerTurn } from "../../factory/item-cost";
import type { InboxService } from "../../inbox-service";
import type { SessionRepo } from "../../sessions/repo";
import type { ContextDrafts } from "../drafts";
import type { ImportFiles } from "./files";
import type { PageReader } from "./page-reader";
import type { SlotRef } from "./steps";
import type { ContextImportStore } from "./store";

/** The session service, as the import uses it. */
export interface ImportSessionPort {
  start(req: StartSessionRequest): Promise<StartSessionResponse>;
  send(
    sessionId: string,
    req: { input: { text: string; attachments: []; from: "codefactory" }; whenBusy: "queue" },
    from: "codefactory",
  ): Promise<unknown>;
  stop(sessionId: string): Promise<unknown>;
}

/** Whether a provider can take new work now, and what to tell the person when it can't. */
export interface ProviderReadiness {
  runnable: boolean;
  message: string | null;
}

/** Everything the import's steps need; built once by `ContextImportService`. */
export interface ImportContext {
  store: ContextImportStore;
  files: ImportFiles;
  repo: Pick<SessionRepo, "find" | "list" | "turnCount" | "rootTurnIds" | "turn">;
  sessions: ImportSessionPort;
  /** Priced ledger turns of these sessions (`UsageService.turnsOf`). */
  turnsOf: (sessionIds: ReadonlySet<string>) => LedgerTurn[];
  inbox: Pick<InboxService, "find" | "put" | "list">;
  drafts: Pick<ContextDrafts, "submit" | "list">;
  /** Slugs of the project's library documents. */
  librarySlugs: (projectId: string) => string[];
  /** Reads the page open in a session's browser. */
  readPage: PageReader;
  /** The providers the home runner offers. */
  providers: () => ProviderInfo[];
  /** The provider settings name for a project's new agent sessions; null when left to Auto. */
  configuredProvider: (projectId: string) => string | null;
  /** Whether new work can start on a provider now (installed, signed in, not at its limit). */
  providerReady: (providerId: string) => Promise<ProviderReadiness>;
  /** Hide a finished stage session and free what it holds; absent: sessions are left as they are. */
  archive?: (sessionId: string) => Promise<unknown>;
  now: () => Date;
  log?: (message: string) => void;
}

/**
 * Apply a transition to the import as it is stored now and save it when it changed (the steps
 * return the same object when they change nothing). Synchronous, so nothing comes between the
 * read and the write. Undefined when the import doesn't exist.
 */
export function mutate(
  ctx: Pick<ImportContext, "store">,
  importId: string,
  change: (imp: ContextImport) => ContextImport,
): ContextImport | undefined {
  const current = ctx.store.find(importId);
  if (!current) return undefined;
  const next = change(current);
  return next === current ? current : ctx.store.save(next);
}

/** A stage session and the work it holds right now. */
export interface StageRole {
  import: ContextImport;
  role: ContextImportRole;
  ref: SlotRef;
}

const ROLE: Record<SlotRef["stage"], ContextImportRole> = {
  collect: "collector",
  plan: "planner",
  write: "writer",
  check: "checker",
};

/** The role of a slot's session. */
export function roleOfSlot(ref: SlotRef): ContextImportRole {
  return ROLE[ref.stage];
}

/** Statuses of a session that can't take another message: its work needs a new session. */
export function isDead(session: Session | undefined): boolean {
  return (
    !session ||
    session.status === "failed" ||
    session.status === "stopped" ||
    Boolean(session.archivedAt)
  );
}

/** Raise, refresh or close the one inbox item an import has. */
export function importInbox(
  ctx: Pick<ImportContext, "inbox" | "now">,
  imp: ContextImport,
  item: Pick<InboxItem, "kind" | "notify" | "priority" | "title" | "body"> | null,
): void {
  const id = `inbox:context-import:${imp.id}`;
  const existing = ctx.inbox.find(id);
  const now = ctx.now().toISOString();
  if (!item) {
    if (existing?.status !== "open") return;
    ctx.inbox.put({
      ...existing,
      status: "resolved",
      resolvedAt: now,
      updatedAt: now,
    });
    return;
  }
  if (existing?.status === "open" && existing.title === item.title && existing.body === item.body) {
    return;
  }
  ctx.inbox.put({
    id,
    status: "open",
    ...item,
    projectId: imp.projectId,
    sessionId: null,
    threadId: null,
    itemId: null,
    requestId: null,
    issue: null,
    pr: null,
    automationRunId: null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    resolvedAt: null,
    resolution: null,
  });
}
