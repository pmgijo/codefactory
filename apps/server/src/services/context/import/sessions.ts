import {
  CONTEXT_IMPORT_WORK_KEY_PREFIX,
  type ContextImport,
  type ContextImportRole,
  isActiveSession,
  type Session,
  StartSessionRequest,
  type StartSessionRequestInit,
} from "@codefactory/contracts";
import { ServiceError } from "../../errors";
import type { ImportContext } from "./context";
import { slotKey } from "./control";
import { checkerBrief, collectorBrief, plannerBrief, stageTitle, writerBrief } from "./prompts";
import type { SlotRef } from "./steps";

/**
 * The agent sessions of a site import (§12.7): ordinary sessions, one per piece of work, started
 * through the session service. They read text nobody vetted, so each gets the least it needs:
 * read-only where the provider enforces it (it can't edit the project at all), else Supervised,
 * where a person approves every edit and command. They run in the project folder and get no
 * worktree: they write nothing.
 */

/** `context-import:<importId>:<slot>`: stable, so a restart finds the session it already started. */
export function stageWorkKey(importId: string, ref: SlotRef): string {
  return `${CONTEXT_IMPORT_WORK_KEY_PREFIX}${importId}:${slotKey(ref)}`;
}

/** The import a stage session's work key names, or null when it is no stage session's. */
export function importIdOfWorkKey(workKey: string): string | null {
  if (!workKey.startsWith(CONTEXT_IMPORT_WORK_KEY_PREFIX)) return null;
  const rest = workKey.slice(CONTEXT_IMPORT_WORK_KEY_PREFIX.length);
  const cut = rest.indexOf(":");
  return cut > 0 ? rest.slice(0, cut) : null;
}

/** The slot a stage session's work key names (`collect`, `write:t3`), or null. */
export function slotKeyOfWorkKey(workKey: string): string | null {
  const id = importIdOfWorkKey(workKey);
  return id ? workKey.slice(CONTEXT_IMPORT_WORK_KEY_PREFIX.length + id.length + 1) : null;
}

const STAGE_ROLE: Record<string, ContextImportRole> = {
  collect: "collector",
  plan: "planner",
  write: "writer",
  check: "checker",
};

/** The stage a work key names, as a role (`write:t3` is a writer's), or null. */
export function roleOfWorkKey(workKey: string): ContextImportRole | null {
  const stage = slotKeyOfWorkKey(workKey)?.split(":")[0];
  return (stage && STAGE_ROLE[stage]) || null;
}

/** Whether a session is one an import started (by its work key): its tools are restricted. */
export function isImportSession(session: Pick<Session, "role" | "workKey">): boolean {
  return session.role === "agent" && importIdOfWorkKey(session.workKey) !== null;
}

function briefOf(ctx: ImportContext, imp: ContextImport, ref: SlotRef): string {
  if (ref.stage === "collect") return collectorBrief(imp);
  if (ref.stage === "plan") return plannerBrief(imp, ctx.librarySlugs(imp.projectId));
  const topic = imp.topics.find((t) => t.id === ref.topicId);
  if (!topic) throw new Error(`No topic ${ref.topicId}`);
  return ref.stage === "write" ? writerBrief(imp, topic) : checkerBrief(imp, topic);
}

/**
 * Start the slot's session with its brief. Returns the session's id: the new one, or the live
 * one that already has this work (started before a restart, which is then adopted, not doubled).
 */
export async function startStage(
  ctx: ImportContext,
  imp: ContextImport,
  ref: SlotRef,
): Promise<string> {
  const title = stageTitle(imp, ref);
  const base: StartSessionRequestInit = {
    projectId: imp.projectId,
    provider: imp.provider,
    purpose: title,
    title,
    workKey: stageWorkKey(imp.id, ref),
    workspace: { mode: "repo_root" },
    input: { text: briefOf(ctx, imp, ref), attachments: [], from: "codefactory" },
  };
  let result: Awaited<ReturnType<ImportContext["sessions"]["start"]>>;
  try {
    result = await ctx.sessions.start(
      StartSessionRequest.parse({ ...base, autonomy: "read_only" }),
    );
  } catch (error) {
    if (!(error instanceof ServiceError) || error.code !== "read_only_unsupported") throw error;
    result = await ctx.sessions.start(
      StartSessionRequest.parse({ ...base, autonomy: "supervised" }),
    );
  }
  if (result.status === "started" || result.status === "queued" || result.status === "joined") {
    return result.sessionId;
  }
  if (result.status === "conflict") {
    const existing = result.existing.find((w) => w.sessionId)?.sessionId;
    if (existing) return existing;
  }
  throw new Error(`The ${ref.stage} session did not start (${result.status})`);
}

/** Send a stage session a message from CodeFactory; it waits behind a running turn. */
export async function sendStage(ctx: ImportContext, sessionId: string, text: string) {
  await ctx.sessions.send(
    sessionId,
    { input: { text, attachments: [], from: "codefactory" }, whenBusy: "queue" },
    "codefactory",
  );
}

/** Stop a session; failures are only logged. */
export async function stopStage(ctx: ImportContext, sessionId: string): Promise<void> {
  try {
    const session = ctx.repo.find(sessionId)?.session;
    if (session && (isActiveSession(session) || session.status === "idle")) {
      await ctx.sessions.stop(sessionId);
    }
  } catch (error) {
    ctx.log?.(
      `context import: stop ${sessionId}: ${error instanceof Error ? error.message : error}`,
    );
  }
}

/** Why a session's last turn (or its start) failed, in the provider's words; null when it didn't. */
export function failureOf(
  ctx: Pick<ImportContext, "repo">,
  session: Session,
): { message: string; kind: string | null } | null {
  const last = ctx.repo.rootTurnIds(session).at(-1);
  if (!last) {
    return session.startError
      ? { message: session.startError.message, kind: session.startError.kind ?? null }
      : null;
  }
  const turn = ctx.repo.turn(session.id, last);
  if (turn?.status !== "failed" || !turn.error) return null;
  return { message: turn.error.message, kind: turn.error.kind ?? null };
}

/** Failures that are the provider's, not the work's: every other session would fail the same way. */
const PROVIDER_KINDS = new Set(["auth", "setup", "usage_limit"]);

export function isProviderFailure(failure: { kind: string | null } | null): boolean {
  return failure?.kind != null && PROVIDER_KINDS.has(failure.kind);
}
