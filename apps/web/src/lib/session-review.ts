import type { Session, SessionReviewHold } from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import { useClient } from "@/lib/api";
import { queueKey } from "@/lib/queue";
import { onLiveEvent } from "@/lib/realtime";

const reviewKey = (sessionId: string) => ["session-detail", sessionId, "review"] as const;

/**
 * The review that holds a session (§9): it runs in the session's own folder, so the session
 * takes no turn and a message sent to it is queued until the review ends or is cancelled. Read
 * from the session's detail, and read again whenever a session changes (the review's status
 * moves, which is what ends the hold).
 */
export function useReviewHold(session: Session): SessionReviewHold | null {
  const client = useClient();
  const queryClient = useQueryClient();
  const sessionId = session.id;
  useEffect(
    () =>
      onLiveEvent((env) => {
        if (env.type === "session.created" || env.type === "session.updated") {
          void queryClient.invalidateQueries({ queryKey: reviewKey(sessionId) });
        }
      }),
    [queryClient, sessionId],
  );
  const { data } = useQuery({
    queryKey: reviewKey(sessionId),
    queryFn: async () => (await client.getSessionDetail(session.id)).review ?? null,
  });
  return data ?? null;
}

/** Cancel review: stops the reviews holding the session; what was queued is delivered. */
export function useCancelReview(session: Session) {
  const client = useClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => client.cancelReview(session.id),
    onSuccess: ({ cancelled }) => {
      if (cancelled === 0) toast("No review was running");
      void queryClient.invalidateQueries({ queryKey: ["session-detail", session.id] });
      void queryClient.invalidateQueries({ queryKey: queueKey(session.id) });
    },
    onError: (error) =>
      toast.error("Couldn't cancel the review", {
        description: error instanceof Error ? error.message : String(error),
      }),
  });
}
