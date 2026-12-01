import {
  clarifyApplies,
  type Project,
  type Session,
  type SessionClarify,
} from "@codefactory/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useClient } from "@/lib/api";
import { onLiveEvent } from "@/lib/realtime";

const clarifyKey = (sessionId: string) => ["session-detail", sessionId, "clarify"] as const;

/**
 * A session's Clarify record (gated flows §16.5), for its rail: read from the session's detail,
 * only where Clarify applies (a session from an issue in an Assisted or Manual GitHub project), and
 * read again whenever a session changes or a checkpoint is taken (a question asked or answered moves
 * its status, and a turn that changed files ends with a checkpoint). Null where it doesn't apply,
 * or from a server from before it.
 */
export function useSessionClarify(
  session: Pick<Session, "id" | "issue">,
  project: Pick<Project, "kind" | "autonomyMode"> | undefined,
): SessionClarify | null {
  const client = useClient();
  const queryClient = useQueryClient();
  const sessionId = session.id;
  const applies = clarifyApplies(session, project);
  useEffect(() => {
    if (!applies) return;
    return onLiveEvent((env) => {
      const changed =
        (env.type === "session.updated" && env.payload.session.id === sessionId) ||
        (env.type === "checkpoint.created" && env.payload.checkpoint.sessionId === sessionId);
      if (changed) void queryClient.invalidateQueries({ queryKey: clarifyKey(sessionId) });
    });
  }, [applies, queryClient, sessionId]);
  const { data } = useQuery({
    queryKey: clarifyKey(sessionId),
    queryFn: async () => (await client.getSessionDetail(sessionId)).clarify ?? null,
    enabled: applies,
  });
  return applies ? (data ?? null) : null;
}
