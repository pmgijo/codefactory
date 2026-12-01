import {
  clarifyApplies,
  type Project,
  type Session,
  type SessionClarify,
  type SessionClarifyQuestion,
} from "@codefactory/contracts";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { items } from "../../db/schema";

/**
 * A session's Clarify as its record says it (gated flows §16.5): the agent's first question to the
 * person, when it came before any file change, and whether a file change came first. Read from the
 * session's items only: its question cards (not an MCP server's form) and its completed file edits,
 * in the order they were recorded. Nothing reads the model's prose.
 */
export function readSessionClarify(db: Db, sessionId: string): SessionClarify {
  const rows = db
    .select({ kind: items.kind, status: items.status, data: items.data })
    .from(items)
    .where(
      and(
        eq(items.sessionId, sessionId),
        or(
          eq(items.kind, "user_question"),
          and(
            eq(items.kind, "tool_call"),
            eq(items.status, "completed"),
            sql`json_extract(${items.data}, '$.toolKind') = 'file_edit'`,
          ),
        ),
      ),
    )
    .orderBy(asc(items.createdAt), asc(items.position))
    .all();
  let question: SessionClarifyQuestion | null = null;
  for (const { data } of rows) {
    if (data.kind === "user_question") {
      // Only the first question counts, and only the agent's own (an MCP form is a tool's).
      if (!question && !data.mcpServer) {
        question = { status: data.status, decidedBy: data.decidedBy ?? null, changedAfter: false };
      }
      continue;
    }
    if (data.kind !== "tool_call" || data.toolKind !== "file_edit" || data.changes.length === 0) {
      continue;
    }
    // The first change settles it: before any question, or after the first one.
    if (!question) return { question: null, changedFirst: true };
    question.changedAfter = true;
    break;
  }
  return { question, changedFirst: false };
}

/** The session's Clarify record for its detail, where Clarify applies to it; null otherwise. */
export function sessionClarify(
  db: Db,
  session: Pick<Session, "id" | "issue">,
  project: Pick<Project, "kind" | "autonomyMode"> | null | undefined,
): SessionClarify | null {
  return clarifyApplies(session, project) ? readSessionClarify(db, session.id) : null;
}
