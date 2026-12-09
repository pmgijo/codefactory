import {
  type TeamsChat,
  type TeamsConnection,
  type TeamsMeeting,
  teamsConfigured,
} from "@codefactory/contracts";
import type { TeamsApi } from "../teams-api";
import { ago } from "./fixtures/helpers";
import type { MockWorld } from "./world";

/**
 * The mock client's Teams (`docs/teams-meeting-source.md`): signing in succeeds at once once the
 * tenant and app id are set, and the calendar holds a few made-up meetings.
 */

const MEETINGS: TeamsMeeting[] = [
  {
    id: "m1",
    subject: "Checkout redesign workshop",
    start: ago(60 * 26),
    end: ago(60 * 25),
    organizer: "Ana Lee",
    joinUrl:
      "https://teams.microsoft.com/l/meetup-join/19%3ameeting_Y2hlY2tvdXQ%40thread.v2/0?context=%7b%7d",
  },
  {
    id: "m2",
    subject: "Payments stand-up",
    start: ago(60 * 50),
    end: ago(60 * 49.75),
    organizer: "Ben Ortiz",
    joinUrl:
      "https://teams.microsoft.com/l/meetup-join/19%3ameeting_cGF5bWVudHM%40thread.v2/0?context=%7b%7d",
  },
];

const CHATS: TeamsChat[] = [
  { id: "19:checkout-squad@thread.v2", name: "Checkout squad", kind: "group", updatedAt: ago(30) },
  {
    id: "19:aaaa_bbbb@unq.gbl.spaces",
    name: "Ana Lee, You",
    kind: "one_on_one",
    updatedAt: ago(90),
  },
  {
    id: "19:meeting_Y2hlY2tvdXQ@thread.v2",
    name: "Checkout redesign workshop",
    kind: "meeting",
    updatedAt: ago(60 * 25),
  },
];

const has = (text: string, q?: string) =>
  !q?.trim() || text.toLowerCase().includes(q.trim().toLowerCase());

export function mockTeamsApi(world: MockWorld): TeamsApi {
  const connected = { registered: false, teams_web: false };
  const status = (): TeamsConnection => {
    const settings = world.snapshot.settings.teams;
    const base = {
      account: null,
      transcripts: settings.connection === "registered" && settings.transcripts,
      error: null,
      connection: settings.connection,
    };
    if (!teamsConfigured(settings)) return { state: "unconfigured", ...base };
    if (!connected[settings.connection]) return { state: "disconnected", ...base };
    return { ...base, state: "connected", account: { name: "You", email: "you@acme.com" } };
  };
  return {
    status: async () => status(),
    connect: async () => {
      const settings = world.snapshot.settings.teams;
      connected[settings.connection] = teamsConfigured(settings);
      return { authorizeUrl: null };
    },
    disconnect: async () => {
      connected[world.snapshot.settings.teams.connection] = false;
      return status();
    },
    meetings: async (q) => ({
      meetings: connected[world.snapshot.settings.teams.connection]
        ? MEETINGS.filter((m) => has(m.subject, q))
        : [],
    }),
    chats: async (q) => ({
      chats: connected[world.snapshot.settings.teams.connection]
        ? CHATS.filter((c) => has(c.name, q))
        : [],
    }),
  };
}
