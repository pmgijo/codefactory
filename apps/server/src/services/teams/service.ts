import {
  TEAMS_CALLBACK_PATH,
  type TeamsChatsResponse,
  type TeamsConnection,
  type TeamsConnectResponse,
  type TeamsMeetingsResponse,
  type TeamsSettings,
  teamsConfigured,
} from "@codefactory/contracts";
import { badRequest } from "../errors";
import { captionsToText } from "../requirements/text";
import type { SecretStore } from "../secrets";
import { chatTitle, findChats } from "./chats";
import {
  chatIdFromJoinUrl,
  chatText,
  Graph,
  GraphError,
  isChatId,
  meetingByJoinUrl,
  recentMeetings,
  transcriptsVtt,
} from "./graph";
import { type FetchLike, TeamsOAuth, TeamsSignInNeeded } from "./oauth";
import { sharePointText } from "./sharepoint";
import { TeamsWebAuth } from "./web-auth";
import { TeamsWebChat } from "./web-chat";

/**
 * Microsoft Teams for requirements briefs (`docs/teams-meeting-source.md`): the sign-in, the
 * person's recent meetings, and a meeting's chat and transcript read as one source. Read only.
 */

export interface TeamsServiceDeps {
  secrets: SecretStore;
  settings: () => TeamsSettings;
  /** The server's own address (`http://localhost:<port>`), for Microsoft to send the browser back. */
  serverUrl: () => string;
  /** Requests to Microsoft (tests script them). */
  fetch?: FetchLike;
  now?: () => Date;
  /** Whether the sign-in asks for SharePoint and OneDrive files (while Product Studio is on). */
  files?: () => boolean;
}

/** What a meeting reads as, for a brief's source. */
export interface TeamsMeetingText {
  title: string;
  text: string;
  /** What couldn't be read and why, said in the source so the analyst knows it's missing. */
  missing: string[];
}

const DAY = 24 * 60 * 60_000;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Graph's refusal in words a person can act on. */
function explain(error: unknown, what: string): string {
  if (error instanceof GraphError) {
    if (error.status === 401) return `${what}: the Teams sign-in expired; sign in again`;
    if (error.status === 403) {
      return `${what}: your organisation hasn't allowed CodeFactory to read this (an admin may need to grant consent)`;
    }
    if (error.status === 404) return `${what}: not found, or you can't see it`;
  }
  return `${what}: ${message(error)}`;
}

export class TeamsService {
  readonly oauth: TeamsOAuth;
  private readonly graph: Graph;
  private readonly fetch: FetchLike;
  private readonly webAuth: TeamsWebAuth;
  private readonly webChat: TeamsWebChat;
  private error: string | null = null;
  private account: TeamsConnection["account"] = null;

  constructor(private readonly deps: TeamsServiceDeps) {
    this.fetch = deps.fetch ?? ((url, init) => fetch(url, init));
    const now = () => (deps.now?.() ?? new Date()).getTime();
    this.oauth = new TeamsOAuth(deps.secrets, this.fetch, now, deps.files);
    this.graph = new Graph(this.fetch, () => this.oauth.accessToken(this.settings()));
    this.webAuth = new TeamsWebAuth(deps.secrets, this.fetch, now);
    this.webChat = new TeamsWebChat(this.webAuth, this.fetch);
  }

  private settings(): TeamsSettings {
    return this.deps.settings();
  }

  private redirectUri(): string {
    return `${this.deps.serverUrl()}${TEAMS_CALLBACK_PATH}`;
  }

  async status(): Promise<TeamsConnection> {
    const settings = this.settings();
    const base = {
      account: null,
      transcripts: settings.transcripts,
      error: null,
      connection: settings.connection,
    };
    if (settings.connection === "teams_web") {
      const web = { ...base, transcripts: false };
      if (this.webAuth.waiting) return { state: "pending", ...web };
      if (this.webAuth.error) return { ...web, state: "error", error: this.webAuth.error };
      return { ...web, state: (await this.webAuth.signedIn()) ? "connected" : "disconnected" };
    }
    if (!teamsConfigured(settings)) return { state: "unconfigured", ...base };
    if (this.oauth.waiting) return { state: "pending", ...base };
    if (!(await this.oauth.signedIn(settings))) return { state: "disconnected", ...base };
    if (this.account === null && this.error === null) await this.loadAccount();
    const transcripts = await this.oauth.canReadTranscripts(settings);
    if (this.error)
      return {
        state: "error",
        account: this.account,
        transcripts,
        error: this.error,
        connection: settings.connection,
      };
    return {
      state: "connected",
      account: this.account,
      transcripts,
      error: null,
      connection: settings.connection,
    };
  }

  private async loadAccount(): Promise<void> {
    try {
      const me = await this.graph.json<{
        displayName?: string;
        mail?: string | null;
        userPrincipalName?: string;
      }>("/me?$select=displayName,mail,userPrincipalName");
      this.account = {
        name: me.displayName ?? me.userPrincipalName ?? "Signed in",
        email: me.mail ?? me.userPrincipalName ?? null,
      };
    } catch (error) {
      this.error = explain(error, "Couldn't read your Microsoft account");
    }
  }

  /** Start the sign-in: Microsoft's page to open in the browser. */
  connect(): TeamsConnectResponse {
    const settings = this.settings();
    if (settings.connection === "teams_web") {
      this.webChat.clear();
      this.webAuth.begin();
      return { authorizeUrl: null };
    }
    if (!teamsConfigured(settings)) {
      throw badRequest(
        "Set your organisation's tenant and CodeFactory's app id in Settings > Microsoft Teams first",
        "teams_unconfigured",
      );
    }
    return { authorizeUrl: this.oauth.begin(settings, this.redirectUri()) };
  }

  /** The browser came back from Microsoft. */
  async callback(code: string | undefined, state: string | undefined): Promise<void> {
    await this.oauth.finish(code, state);
    this.error = null;
    this.account = null;
  }

  async disconnect(): Promise<void> {
    if (this.settings().connection === "teams_web") {
      this.webChat.clear();
      await this.webAuth.clear();
    } else await this.oauth.clear();
    this.error = null;
    this.account = null;
  }

  /** Run a Graph read; a refused sign-in is remembered, so the status says to sign in again. */
  private async read<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof TeamsSignInNeeded) {
        this.error = error.message;
        throw badRequest(error.message, "teams_sign_in");
      }
      if (error instanceof GraphError && error.status === 401) {
        this.error = "The Teams sign-in expired: sign in again";
        throw badRequest(this.error, "teams_sign_in");
      }
      throw error;
    }
  }

  /**
   * The person's Teams meetings up to a day ahead, newest first: the last two weeks, or with `q`,
   * those of the last 90 days whose subject contains it.
   */
  async meetings(q = ""): Promise<TeamsMeetingsResponse> {
    if (this.settings().connection === "teams_web") {
      throw badRequest(
        "Calendar meetings aren't available with Teams web sign-in. Choose the meeting under Chats instead.",
        "teams_unreadable",
      );
    }
    const now = this.deps.now?.() ?? new Date();
    const back = (q.trim() ? 90 : 14) * DAY;
    const meetings = await this.read(() =>
      recentMeetings(this.graph, new Date(now.getTime() - back), new Date(now.getTime() + DAY), q),
    ).catch((error: unknown) => {
      if (error instanceof GraphError) {
        throw badRequest(explain(error, "Couldn't list your meetings"), "teams_unreadable");
      }
      throw error;
    });
    return { meetings };
  }

  /** The person's chats whose name or members contain `q`, most recently active first. */
  async chats(q = ""): Promise<TeamsChatsResponse> {
    if (this.settings().connection === "teams_web") return { chats: await this.webChat.chats(q) };
    const chats = await this.read(() => findChats(this.graph, q)).catch((error: unknown) => {
      if (error instanceof GraphError) {
        throw badRequest(explain(error, "Couldn't list your chats"), "teams_unreadable");
      }
      throw error;
    });
    return { chats };
  }

  /** A chat's latest messages (up to 2,000), oldest first, as a source. */
  async readChat(chatId: string, lastDays?: number): Promise<TeamsMeetingText> {
    if (!isChatId(chatId)) throw badRequest("Not a Teams chat id", "teams_unreadable");
    const until = this.deps.now?.() ?? new Date();
    const range =
      lastDays === undefined
        ? undefined
        : {
            since: new Date(until.getTime() - lastDays * DAY),
            until,
          };
    const heading = range
      ? `## Chat\n\nMessages from ${range.since.toISOString()} to ${range.until.toISOString()} (up to 2,000 latest messages).`
      : "## Chat";
    const empty = range
      ? "This chat has no messages in the selected date range"
      : "This chat has no messages to read";
    if (this.settings().connection === "teams_web") {
      const text = await this.webChat.messages(chatId, range);
      if (!text) throw badRequest(empty, "teams_unreadable");
      const missing = chatId.startsWith("19:meeting_")
        ? [
            "Transcript: not available with Teams web sign-in; add the downloaded transcript as a file",
          ]
        : [];
      return {
        title: "Teams chat",
        text: `${heading}\n\n${text}${missing.length ? `\n\nNot included: ${missing.join("; ")}.` : ""}`,
        missing,
      };
    }
    return this.read(async () => {
      try {
        const [title, text] = await Promise.all([
          chatTitle(this.graph, chatId).catch(() => "Teams chat"),
          chatText(this.graph, chatId, range),
        ]);
        if (!text) throw badRequest(empty, "teams_unreadable");
        return { title: title.slice(0, 300), text: `${heading}\n\n${text}`, missing: [] };
      } catch (error) {
        if (error instanceof GraphError && error.status !== 401) {
          throw badRequest(explain(error, "Couldn't read this chat"), "teams_unreadable");
        }
        throw error;
      }
    });
  }

  /**
   * A SharePoint or OneDrive file, or the text files of a folder, read through the Microsoft
   * sign-in (Graph, with Files.Read.All), as a source.
   */
  async readSharePoint(link: string): Promise<{ title: string; text: string }> {
    if (this.settings().connection === "teams_web") {
      throw badRequest(
        "SharePoint needs the Microsoft sign-in (Settings, Teams), not the Teams web sign-in",
        "teams_unreadable",
      );
    }
    return this.read(async () => {
      try {
        return await sharePointText(this.graph, this.fetch, link);
      } catch (error) {
        if (error instanceof GraphError && error.status === 403) {
          throw badRequest(
            "Microsoft didn't allow reading this file. Sign in to Microsoft again (Settings, Teams) to allow reading SharePoint files; your organisation may need to approve that.",
            "teams_unreadable",
          );
        }
        if (error instanceof GraphError && error.status !== 401) {
          throw badRequest(
            explain(error, "Couldn't read this SharePoint link"),
            "teams_unreadable",
          );
        }
        if (
          error instanceof Error &&
          !(error instanceof GraphError) &&
          !(error instanceof TeamsSignInNeeded)
        ) {
          throw badRequest(error.message, "teams_unreadable");
        }
        throw error;
      }
    });
  }

  /**
   * A meeting's chat and transcripts as one text. Either may be missing (no chat, transcription
   * off, not allowed); the text says which and why. Nothing readable at all is an error.
   */
  async readMeeting(joinUrl: string): Promise<TeamsMeetingText> {
    if (this.settings().connection === "teams_web") {
      const chatId = chatIdFromJoinUrl(joinUrl);
      if (!chatId)
        throw badRequest(
          "This link has no chat id. Choose the meeting under Chats instead.",
          "teams_unreadable",
        );
      return this.readChat(chatId);
    }
    return this.read(async () => {
      const settings = this.settings();
      const missing: string[] = [];
      const meeting = await meetingByJoinUrl(this.graph, joinUrl).catch((error: unknown) => {
        if (error instanceof GraphError && error.status === 401) throw error;
        missing.push(explain(error, "The meeting's details"));
        return null;
      });
      const thread = meeting?.chatInfo?.threadId;
      const chatId = thread && isChatId(thread) ? thread : chatIdFromJoinUrl(joinUrl);
      const parts: string[] = [];

      if (meeting && settings.transcripts && (await this.oauth.canReadTranscripts(settings))) {
        try {
          const vtts = await transcriptsVtt(this.graph, meeting.id);
          if (vtts.length === 0) missing.push("Transcript: none (transcription wasn't on)");
          for (const vtt of vtts) parts.push(`## Transcript\n\n${captionsToText(vtt)}`);
        } catch (error) {
          if (error instanceof GraphError && error.status === 401) throw error;
          missing.push(explain(error, "Transcript"));
        }
      } else if (meeting) {
        missing.push("Transcript: not read (the Teams sign-in doesn't include transcripts)");
      }

      if (chatId) {
        try {
          const chat = await chatText(this.graph, chatId);
          if (chat) parts.push(`## Meeting chat\n\n${chat}`);
          else missing.push("Meeting chat: no messages");
        } catch (error) {
          if (error instanceof GraphError && error.status === 401) throw error;
          missing.push(explain(error, "Meeting chat"));
        }
      } else {
        missing.push("Meeting chat: this link doesn't say which chat it is");
      }

      if (parts.length === 0) {
        throw badRequest(
          `Nothing could be read from this meeting. ${missing.join(". ")}.`,
          "teams_unreadable",
        );
      }
      const when = meeting?.startDateTime ? ` (${meeting.startDateTime.slice(0, 10)})` : "";
      const title = `${meeting?.subject?.trim() || "Teams meeting"}${when}`.slice(0, 300);
      const notes = missing.length ? `\n\nNot included: ${missing.join("; ")}.` : "";
      return { title, text: `${parts.join("\n\n")}${notes}`, missing };
    });
  }
}
