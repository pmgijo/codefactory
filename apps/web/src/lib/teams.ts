import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useClient } from "./api";
import { platform } from "./platform";

/**
 * Teams in the UI (`docs/teams-meeting-source.md`): whether CodeFactory can read Teams, the
 * sign-in (opened in the browser) and the person's recent meetings.
 */

const statusKey = ["teams", "status"] as const;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The sign-in's status; checked every two seconds while a sign-in waits for the browser. */
export function useTeamsStatus(key = "") {
  const client = useClient();
  return useQuery({
    queryKey: [...statusKey, key],
    queryFn: () => client.teams.status(),
    refetchInterval: (q) => (q.state.data?.state === "pending" ? 2_000 : false),
    refetchOnWindowFocus: true,
  });
}

/** Sign in, sign out. Signing in opens Microsoft's page in the browser. */
export function useTeamsSignIn() {
  const client = useClient();
  const queryClient = useQueryClient();
  const settle = () => void queryClient.invalidateQueries({ queryKey: ["teams"] });
  const signIn = useMutation({
    mutationFn: () => client.teams.connect(),
    onSuccess: ({ authorizeUrl }) => {
      if (authorizeUrl) {
        platform.openExternal(authorizeUrl);
        toast("Finish signing in to Microsoft in your browser");
      } else toast("Finish signing in to Teams in the new browser window");
      settle();
    },
    onError: (error) =>
      toast.error("Couldn't start the sign-in to Microsoft", { description: message(error) }),
  });
  const signOut = useMutation({
    mutationFn: () => client.teams.disconnect(),
    onSuccess: () => settle(),
    onError: (error) => toast.error("Couldn't sign out", { description: message(error) }),
  });
  return { signIn, signOut };
}

/** The person's Teams meetings (recent, or matching `q`), when signed in. */
export function useTeamsMeetings(enabled: boolean, q = "") {
  const client = useClient();
  return useQuery({
    queryKey: ["teams", "meetings", q],
    queryFn: () => client.teams.meetings(q),
    enabled,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

/** The person's Teams chats (most recent, or matching `q`), when signed in. */
export function useTeamsChats(enabled: boolean, q = "") {
  const client = useClient();
  return useQuery({
    queryKey: ["teams", "chats", q],
    queryFn: () => client.teams.chats(q),
    enabled,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}
