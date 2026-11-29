import { useNavigate, useParams } from "@tanstack/react-router";
import { useCallback } from "react";
import { useSnapshot } from "@/lib/queries";
import { nextWaiting } from "@/lib/session-tabs";

/**
 * Opens the next session that waits on you, after the one on screen (longest waiting first,
 * wrapping round). Does nothing when no session waits.
 */
export function useJumpToWaiting(): () => void {
  const { data } = useSnapshot();
  const navigate = useNavigate();
  const { sessionId } = useParams({ strict: false }) as { sessionId?: string };
  const sessions = data?.sessions;
  return useCallback(() => {
    const next = nextWaiting(sessions ?? [], sessionId);
    if (next) void navigate({ to: "/sessions/$sessionId", params: { sessionId: next.id } });
  }, [sessions, sessionId, navigate]);
}
