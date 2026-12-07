import {
  TeamsChatsResponse,
  TeamsConnection,
  TeamsConnectResponse,
  TeamsMeetingsResponse,
} from "@codefactory/contracts";
import type { Fetcher } from "./http";

/**
 * Microsoft Teams (`docs/teams-meeting-source.md`): the sign-in to Microsoft, and the person's
 * recent meetings to read into a requirements brief. Set up in `settings.teams`.
 */
export interface TeamsApi {
  /** Whether CodeFactory can read Teams, and as whom. */
  status(): Promise<TeamsConnection>;
  /** Start the sign-in: Microsoft's page to open in the browser. 400 `teams_unconfigured`. */
  connect(): Promise<TeamsConnectResponse>;
  /** Sign out: the tokens are forgotten. */
  disconnect(): Promise<TeamsConnection>;
  /** The person's Teams meetings, newest first: the last two weeks, or those matching `q`. */
  meetings(q?: string): Promise<TeamsMeetingsResponse>;
  /** The person's chats, most recently active first; `q` matches a chat's name or members. */
  chats(q?: string): Promise<TeamsChatsResponse>;
}

const search = (q: string) => (q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "");

export function httpTeamsApi(http: Fetcher): TeamsApi {
  const { get, post } = http;
  const status = (v: unknown) => TeamsConnection.parse(v);
  return {
    status: () => get("/teams", status),
    connect: () => post("/teams/connect", {}, (v) => TeamsConnectResponse.parse(v)),
    disconnect: () => post("/teams/disconnect", {}, status),
    meetings: (q = "") => get(`/teams/meetings${search(q)}`, (v) => TeamsMeetingsResponse.parse(v)),
    chats: (q = "") => get(`/teams/chats${search(q)}`, (v) => TeamsChatsResponse.parse(v)),
  };
}
