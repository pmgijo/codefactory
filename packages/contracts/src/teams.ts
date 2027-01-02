import { z } from "zod";

/**
 * Microsoft Teams as a requirements source (`docs/teams-meeting-source.md`). CodeFactory reads a
 * meeting's chat and, where allowed, its transcript with the person's own sign-in, from the
 * server, into a requirements brief (§12.9). Nothing is written to Teams.
 *
 * - The registered connection uses a tenant and app id; the opt-in Teams web connection uses
 *   the Teams web client and an undocumented chat service.
 * - The sign-in's tokens live in the OS keychain, never in a log, an API answer or an agent.
 */

/** Microsoft's sign-in host; the only one CodeFactory sends a Teams sign-in to. */
export const MICROSOFT_LOGIN_URL = "https://login.microsoftonline.com";
/** Microsoft Graph; the only host CodeFactory reads Teams from. */
export const MICROSOFT_GRAPH_URL = "https://graph.microsoft.com/v1.0";
/** Where Microsoft sends the browser back; registered without a port (any port matches). */
export const TEAMS_CALLBACK_PATH = "/api/teams/callback";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A tenant: its id (a GUID) or a verified domain (`acme.onmicrosoft.com`, `acme.com`). */
export const TeamsTenant = z
  .string()
  .trim()
  .max(253)
  .refine(
    (value) =>
      value === "" ||
      GUID.test(value) ||
      /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value),
    { message: "Your organisation's tenant id (a GUID) or its domain, such as acme.com" },
  );

/** The id of the app registered for CodeFactory in the tenant (Application (client) ID). */
export const TeamsClientId = z
  .string()
  .trim()
  .refine((value) => value === "" || GUID.test(value), {
    message: "The app's Application (client) ID, a GUID",
  });

/** `settings.teams`: connection method and registered-app settings. */
export const TeamsSettings = z.object({
  /** Registered Graph application, or the opt-in Teams web-client connection. */
  connection: z.enum(["registered", "teams_web"]).default("registered"),
  tenantId: TeamsTenant.default(""),
  clientId: TeamsClientId.default(""),
  /**
   * Also ask to read meeting transcripts (`OnlineMeetingTranscript.Read.All`). Most organisations
   * need an admin to allow it; turn it off to sign in for meeting chats alone.
   */
  transcripts: z.boolean().default(true),
});
export type TeamsSettings = z.infer<typeof TeamsSettings>;

/** True when Teams can be signed in to: both the tenant and the client id are set. */
export function teamsConfigured(settings: TeamsSettings): boolean {
  return (
    settings.connection === "teams_web" || (settings.tenantId !== "" && settings.clientId !== "")
  );
}

/** The delegated permissions CodeFactory asks for: reading only, the person's own data. */
export function teamsScopes(
  settings: Pick<TeamsSettings, "transcripts">,
  opts: { files?: boolean } = {},
): string[] {
  return [
    "offline_access",
    "User.Read",
    "Calendars.Read",
    "OnlineMeetings.Read",
    "Chat.Read",
    ...(settings.transcripts ? ["OnlineMeetingTranscript.Read.All"] : []),
    // SharePoint and OneDrive files, asked only while Product Studio (which reads them) is on.
    ...(opts.files ? ["Files.Read.All"] : []),
  ];
}

/**
 * `GET /api/teams`: whether CodeFactory can read Teams.
 * - `unconfigured`: no tenant or client id in settings yet;
 * - `disconnected`: set up, not signed in (or signed out);
 * - `pending`: a sign-in waits for the browser to come back;
 * - `connected`: signed in, as `account`;
 * - `error`: signed in once, but Microsoft refused (`error` says why; sign in again).
 */
export const TeamsConnection = z.object({
  state: z.enum(["unconfigured", "disconnected", "pending", "connected", "error"]),
  connection: z.enum(["registered", "teams_web"]).default("registered"),
  account: z.object({ name: z.string(), email: z.string().nullable() }).nullable(),
  /** Whether the sign-in includes reading transcripts. */
  transcripts: z.boolean(),
  error: z.string().nullable(),
});
export type TeamsConnection = z.infer<typeof TeamsConnection>;

/** `POST /api/teams/connect`: Microsoft's sign-in page to open in the browser. */
export const TeamsConnectResponse = z.object({ authorizeUrl: z.url().nullable() });
export type TeamsConnectResponse = z.infer<typeof TeamsConnectResponse>;

/** A Teams meeting from the person's calendar, to pick as a source. */
export const TeamsMeeting = z.object({
  /** The calendar event's id. */
  id: z.string(),
  subject: z.string(),
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
  organizer: z.string().nullable(),
  joinUrl: z.url(),
});
export type TeamsMeeting = z.infer<typeof TeamsMeeting>;

/**
 * `GET /api/teams/meetings?q=`: the person's Teams meetings, newest first: the last two weeks,
 * or, with `q`, those of the last 90 days whose subject contains it.
 */
export const TeamsMeetingsResponse = z.object({ meetings: z.array(TeamsMeeting) });
export type TeamsMeetingsResponse = z.infer<typeof TeamsMeetingsResponse>;

/** A Teams meeting's join link: what identifies the meeting to read. */
export const TeamsJoinUrl = z
  .url()
  .max(4_000)
  .refine(
    (value) => {
      // Runs even when the value isn't a URL at all, so it must not throw.
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        (url.hostname === "teams.microsoft.com" || url.hostname === "teams.live.com")
      );
    },
    { message: "A Teams meeting link (https://teams.microsoft.com/…)" },
  );

/** A Teams chat id: a group or meeting chat (`19:…@thread.v2`) or a one-to-one chat (`19:…@unq.gbl.spaces`). */
export const TeamsChatId = z
  .string()
  .max(300)
  .regex(
    /^(?:48:notes|19:[A-Za-z0-9_\-.=]+@(thread\.(v2|tacv2|skype)|unq\.gbl\.spaces))$/,
    "A Teams chat id",
  );

/** A chat the person is in, to pick as a source. */
export const TeamsChat = z.object({
  id: TeamsChatId,
  /** The chat's topic, or its members' names when it has none. */
  name: z.string(),
  kind: z.enum(["group", "one_on_one", "meeting"]),
  /** When it last changed. */
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type TeamsChat = z.infer<typeof TeamsChat>;

/** `GET /api/teams/chats?q=`: the person's chats, most recently active first; `q` matches the name. */
export const TeamsChatsResponse = z.object({ chats: z.array(TeamsChat) });
export type TeamsChatsResponse = z.infer<typeof TeamsChatsResponse>;
