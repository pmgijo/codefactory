import {
  type AgentEventOf,
  type InboxItem,
  inboxAttempts,
  isHelperSession,
  type RawEventEnvelope,
  type Session,
} from "@codefactory/contracts";
import { clipKeepingEnd } from "./digest";
import type { DerivedNotice, NoticeLookup } from "./notices";

const clip = (text: string, max = 300) =>
  text.length > max ? `${text.slice(0, max - 3)}...` : text;

function workRef(s: Session) {
  return { sessionId: s.id, workKey: s.workKey, purpose: s.purpose, startedBy: s.startedBy };
}

/**
 * Notices about Chief's helper agents (§8.2), for Chief: a finished turn and a failure wake it,
 * so it can tell the user; a question or approval only rides along, since the user answers those
 * in the session or the inbox. Ids are derived from the source, like every notice.
 */
export function helperNotices(events: RawEventEnvelope[], lookup: NoticeLookup): DerivedNotice[] {
  const out: DerivedNotice[] = [];
  const helper = (id: string | null | undefined) => {
    const s = id ? lookup.session(id) : undefined;
    return s && isHelperSession(s) ? s : undefined;
  };
  for (const e of events) {
    if (e.type === "agent.turn.completed") {
      const event = e.payload as AgentEventOf<"turn.completed">;
      const s = helper(e.sessionId);
      if (!s || s.rootThreadId !== event.threadId) continue;
      if (lookup.turnKind?.(s.id, event.turnId) === "compact") continue;
      const final = lookup.finalMessage(s.id, event.turnId);
      out.push({
        wake: true,
        notice: {
          id: `session.finished:${s.id}:${event.turnId}`,
          type: "session.finished",
          projectId: null,
          target: "orchestrator",
          sessionId: s.id,
          title: `Helper finished: ${s.title ?? s.purpose}`,
          data: {
            ...workRef(s),
            summary: s.result?.summary ?? (final ? clipKeepingEnd(final) : null),
            outcome: s.result?.outcome ?? null,
          },
        },
      });
    } else if (e.type === "inbox.created" || e.type === "inbox.updated") {
      const { item } = e.payload as { item: InboxItem };
      const s = helper(item.sessionId);
      if (!s) continue;
      if (item.kind === "run_failed") {
        if (e.type === "inbox.updated" && !(item.status === "open" && inboxAttempts(item) > 1))
          continue;
        const attempts = inboxAttempts(item);
        out.push({
          wake: true,
          notice: {
            id: `session.failed:${attempts > 1 ? `${item.id}:${attempts}` : item.id}`,
            type: "session.failed",
            projectId: null,
            target: "orchestrator",
            sessionId: s.id,
            title: `Helper failed: ${s.title ?? s.purpose}`,
            data: { ...workRef(s), error: clip(item.body ?? item.title) },
          },
        });
      } else if (
        e.type === "inbox.created" &&
        (item.kind === "question" || item.kind === "approval")
      ) {
        out.push({
          wake: false,
          notice: {
            id: `session.needs_input:${item.id}`,
            type: "session.needs_input",
            projectId: null,
            target: "orchestrator",
            sessionId: s.id,
            title: `Helper needs the user: ${s.title ?? s.purpose}`,
            data: { ...workRef(s), inboxItemId: item.id, kind: item.kind, question: item.title },
          },
        });
      }
    }
  }
  return out;
}
