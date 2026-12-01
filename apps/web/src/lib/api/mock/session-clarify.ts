import {
  clarifyApplies,
  type SessionClarify,
  type SessionClarifyQuestion,
} from "@codefactory/contracts";
import type { MockWorld } from "./world";

/**
 * The mock server's `SessionDetail.clarify`: what the real server reads from a session's items, read
 * from the mock transcript in the order its items were recorded. The webhooks session (from issue
 * #88, its question still open, nothing edited) shows Clarify waiting on you.
 */
export function mockSessionClarify(world: MockWorld, sessionId: string): SessionClarify | null {
  const session = world.snapshot.sessions.find((s) => s.id === sessionId);
  const project = world.snapshot.projects.find((p) => p.id === session?.projectId);
  if (!session || !clarifyApplies(session, project)) return null;
  let question: SessionClarifyQuestion | null = null;
  for (const { item } of Object.values(world.transcript(sessionId).items)) {
    if (item.kind === "user_question") {
      if (!question && !item.mcpServer) {
        question = { status: item.status, decidedBy: item.decidedBy ?? null, changedAfter: false };
      }
      continue;
    }
    const edited =
      item.kind === "tool_call" &&
      item.toolKind === "file_edit" &&
      item.status === "completed" &&
      item.changes.length > 0;
    if (!edited) continue;
    if (!question) return { question: null, changedFirst: true };
    question.changedAfter = true;
    break;
  }
  return { question, changedFirst: false };
}
