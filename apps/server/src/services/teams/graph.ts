import { MICROSOFT_GRAPH_URL, TeamsChatId, type TeamsMeeting } from "@codefactory/contracts";
import { htmlToText } from "../requirements/text";
import { type ChatDateRange, inChatDateRange } from "./chat-date";
import type { FetchLike } from "./oauth";

/**
 * Reading Teams from Microsoft Graph (`docs/teams-meeting-source.md`): the person's recent
 * meetings, a meeting's chat and its transcripts. Every request goes to `MICROSOFT_GRAPH_URL`
 * only; a next-page link pointing anywhere else is refused, so the token never leaves for
 * another host.
 */

/** Graph answered with an error: `status` and Microsoft's own words. */
export class GraphError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Most chat messages read from one meeting. */
const MAX_MESSAGES = 2_000;
/** Most transcripts read from one meeting (a meeting can be transcribed more than once). */
const MAX_TRANSCRIPTS = 3;

export class Graph {
  constructor(
    private readonly fetch: FetchLike,
    private readonly token: () => Promise<string>,
  ) {}

  private url(path: string): string {
    if (path.startsWith("https://")) {
      if (!path.startsWith(`${MICROSOFT_GRAPH_URL}/`)) {
        throw new GraphError(400, "Microsoft Graph pointed to another host: not followed");
      }
      return path;
    }
    return `${MICROSOFT_GRAPH_URL}${path}`;
  }

  private async request(path: string, accept: string): Promise<Response> {
    const response = await this.fetch(this.url(path), {
      headers: { authorization: `Bearer ${await this.token()}`, accept },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      throw new GraphError(response.status, body?.error?.message ?? `HTTP ${response.status}`);
    }
    return response;
  }

  async json<T>(path: string): Promise<T> {
    return (await (await this.request(path, "application/json")).json()) as T;
  }

  async text(path: string, accept: string): Promise<string> {
    return (await this.request(path, accept)).text();
  }

  /** Every page of a list, up to `max` items. */
  async all<T>(path: string, max: number): Promise<T[]> {
    const items: T[] = [];
    let next: string | null = path;
    while (next && items.length < max) {
      const page: { value?: T[]; "@odata.nextLink"?: string } = await this.json(next);
      items.push(...(page.value ?? []));
      next = page["@odata.nextLink"] ?? null;
    }
    return items.slice(0, max);
  }
}

interface GraphEvent {
  id: string;
  subject?: string | null;
  start?: { dateTime: string; timeZone: string };
  end?: { dateTime: string; timeZone: string };
  organizer?: { emailAddress?: { name?: string } };
  isOnlineMeeting?: boolean;
  onlineMeeting?: { joinUrl?: string | null } | null;
}

/** Graph's calendar times are UTC without an offset (we ask for UTC). */
const utc = (value: string | undefined) =>
  value ? new Date(value.endsWith("Z") ? value : `${value}Z`).toISOString() : null;

/** The person's Teams meetings between `from` and `to` whose subject contains `q`, newest first. */
export async function recentMeetings(
  graph: Graph,
  from: Date,
  to: Date,
  q = "",
): Promise<TeamsMeeting[]> {
  const needle = q.trim().toLowerCase();
  const query = new URLSearchParams({
    startDateTime: from.toISOString(),
    endDateTime: to.toISOString(),
    $select: "subject,start,end,organizer,isOnlineMeeting,onlineMeeting",
    $orderby: "start/dateTime desc",
    $top: "100",
  });
  const events = await graph.all<GraphEvent>(`/me/calendarView?${query}`, needle ? 1_000 : 200);
  const meetings: TeamsMeeting[] = [];
  for (const e of events) {
    const joinUrl = e.onlineMeeting?.joinUrl;
    const start = utc(e.start?.dateTime);
    const end = utc(e.end?.dateTime);
    if (!e.isOnlineMeeting || !joinUrl || !start || !end) continue;
    if (needle && !(e.subject ?? "").toLowerCase().includes(needle)) continue;
    if (!/^https:\/\/teams\.(microsoft|live)\.com\//.test(joinUrl)) continue;
    meetings.push({
      id: e.id,
      subject: e.subject?.trim() || "(No subject)",
      start,
      end,
      organizer: e.organizer?.emailAddress?.name ?? null,
      joinUrl,
    });
  }
  return meetings;
}

/**
 * The meeting chat's id in a classic join link (`/l/meetup-join/19%3ameeting_…%40thread.v2/…`),
 * or null (a newer `/meet/<id>` link carries none; the online meeting has it then).
 */
export function chatIdFromJoinUrl(joinUrl: string): string | null {
  const match = /\/l\/meetup-join\/([^/?#]+)/.exec(new URL(joinUrl).pathname);
  if (!match?.[1]) return null;
  let id: string;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return isChatId(id) ? id : null;
}

/** A Teams chat id, such as `19:meeting_abc@thread.v2` or a one-to-one `…@unq.gbl.spaces`. */
export function isChatId(id: string): boolean {
  return TeamsChatId.safeParse(id).success;
}

interface OnlineMeeting {
  id: string;
  subject?: string | null;
  startDateTime?: string | null;
  chatInfo?: { threadId?: string | null } | null;
}

/** The online meeting behind a join link, when Graph lets the person see it. */
export async function meetingByJoinUrl(
  graph: Graph,
  joinUrl: string,
): Promise<OnlineMeeting | null> {
  const filter = `JoinWebUrl eq '${joinUrl.replace(/'/g, "''")}'`;
  const page = await graph.json<{ value?: OnlineMeeting[] }>(
    `/me/onlineMeetings?$filter=${encodeURIComponent(filter)}`,
  );
  return page.value?.[0] ?? null;
}

interface ChatMessage {
  messageType?: string;
  createdDateTime?: string;
  deletedDateTime?: string | null;
  from?: { user?: { displayName?: string | null } | null } | null;
  body?: { contentType?: string; content?: string | null };
  attachments?: { name?: string | null; contentUrl?: string | null }[];
}

/** One chat message as a line: `[2026-12-03 14:02] Ana Lee: words` (UTC). */
function messageLine(m: ChatMessage): string | null {
  if (m.messageType !== "message" || m.deletedDateTime) return null;
  const raw = m.body?.content ?? "";
  const words =
    m.body?.contentType === "html" ? htmlToText(raw).text.replace(/\s+/g, " ") : raw.trim();
  const files = (m.attachments ?? [])
    .map((a) => a.name || a.contentUrl)
    .filter((name): name is string => Boolean(name));
  if (!words && files.length === 0) return null;
  const at = m.createdDateTime ? m.createdDateTime.slice(0, 16).replace("T", " ") : "";
  const who = m.from?.user?.displayName ?? "Someone";
  const attached = files.length ? ` [attached: ${files.join(", ")}]` : "";
  return `[${at}] ${who}: ${words}${attached}`.trim();
}

/** A meeting chat's messages as text, oldest first. */
export async function chatText(
  graph: Graph,
  chatId: string,
  range?: ChatDateRange,
): Promise<string> {
  const messages = await graph.all<ChatMessage>(
    `/chats/${encodeURIComponent(chatId)}/messages?$top=50`,
    MAX_MESSAGES,
  );
  return chatLines(messages, range);
}

/** The lines of a chat's messages, oldest first. */
export function chatLines(messages: ChatMessage[], range?: ChatDateRange): string {
  return messages
    .slice()
    .sort((a, b) => (a.createdDateTime ?? "").localeCompare(b.createdDateTime ?? ""))
    .flatMap((message) => {
      const line = messageLine(message);
      return line && inChatDateRange(message.createdDateTime, range) ? [line] : [];
    })
    .join("\n");
}

/** The meeting's transcripts as WebVTT, oldest first. */
export async function transcriptsVtt(graph: Graph, meetingId: string): Promise<string[]> {
  const at = `/me/onlineMeetings/${encodeURIComponent(meetingId)}/transcripts`;
  const list = await graph.json<{ value?: { id: string; createdDateTime?: string }[] }>(at);
  const items = (list.value ?? [])
    .slice()
    .sort((a, b) => (a.createdDateTime ?? "").localeCompare(b.createdDateTime ?? ""))
    .slice(-MAX_TRANSCRIPTS);
  const out: string[] = [];
  for (const t of items) {
    out.push(
      await graph.text(`${at}/${encodeURIComponent(t.id)}/content?$format=text/vtt`, "text/vtt"),
    );
  }
  return out;
}
