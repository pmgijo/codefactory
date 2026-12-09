import { setTimeout as sleep } from "node:timers/promises";
import { type TeamsChat, TeamsChatId } from "@codefactory/contracts";
import { z } from "zod";
import { htmlToText } from "../requirements/text";
import { type ChatDateRange, inChatDateRange } from "./chat-date";
import type { FetchLike } from "./oauth";
import type { TeamsWebAuth } from "./web-auth";

const messageSchema = z.object({
  content: z.string().optional(),
  messagetype: z.string().optional(),
  composetime: z.string().optional(),
  originalarrivaltime: z.string().optional(),
  imdisplayname: z.string().optional(),
  fromDisplayNameInToken: z.string().optional(),
});
const conversationSchema = z.object({
  id: z.string(),
  threadProperties: z.object({ topic: z.string().optional() }).optional(),
  lastMessage: messageSchema.optional(),
});
const metadata = z
  .object({ backwardLink: z.string().optional(), forwardLink: z.string().optional() })
  .optional();

function trustedHost(raw: string): string {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.msg\.teams\.microsoft\.com$/i.test(url.hostname) ||
    url.port ||
    url.username ||
    url.password
  )
    throw new Error("Teams returned an untrusted chat service address.");
  return url.origin;
}

export class TeamsWebChat {
  private session: { host: string; token: string } | null = null;
  private generation = 0;
  constructor(
    private readonly auth: TeamsWebAuth,
    private readonly fetch: FetchLike,
    private readonly delay: (ms: number) => Promise<void> = sleep,
  ) {}

  clear(): void {
    this.generation++;
    this.session = null;
  }

  private async connect(): Promise<{ host: string; token: string }> {
    const response = await this.fetch("https://authsvc.teams.microsoft.com/v1.0/authz", {
      method: "POST",
      headers: {
        authorization: `Bearer ${await this.auth.accessToken()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ resourceType: 2 }),
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Teams chat sign-in failed (HTTP ${response.status}).`);
    const data = z
      .object({
        tokens: z.object({ skypeToken: z.string().min(1) }),
        regionGtms: z.object({ chatService: z.string() }),
      })
      .parse(await response.json());
    return { host: trustedHost(data.regionGtms.chatService), token: data.tokens.skypeToken };
  }

  private async get(path: string): Promise<unknown> {
    const generation = this.generation;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!this.session) {
        const session = await this.connect();
        if (generation !== this.generation) throw new Error("Teams sign-in was disconnected.");
        this.session = session;
      }
      const session = this.session;
      const url = new URL(path, session.host);
      if (
        url.origin !== session.host ||
        url.username ||
        url.password ||
        !url.pathname.startsWith("/v1/users/ME/conversations")
      ) {
        throw new Error("Teams returned an untrusted chat pagination link.");
      }
      const response = await this.fetch(url.href, {
        headers: { authentication: `skypetoken=${session.token}` },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
      if (generation !== this.generation) throw new Error("Teams sign-in was disconnected.");
      if (response.status === 401 && attempt === 0) {
        this.session = null;
        continue;
      }
      if (!response.ok) throw new Error(`Teams chat request failed (HTTP ${response.status}).`);
      return response.json();
    }
    throw new Error("Teams chat sign-in expired. Sign in again.");
  }

  async chats(query: string): Promise<TeamsChat[]> {
    const chats: TeamsChat[] = [];
    let path: string | undefined = "/v1/users/ME/conversations?view=msnp24Equivalent&pageSize=50";
    for (let page = 0; path && page < 6; page++) {
      if (page) await this.delay(1_000);
      const data = z
        .object({ conversations: z.array(conversationSchema), _metadata: metadata })
        .parse(await this.get(path));
      for (const c of data.conversations) {
        if (!TeamsChatId.safeParse(c.id).success) continue;
        const name =
          c.id === "48:notes"
            ? "Personal notes"
            : c.threadProperties?.topic?.trim() ||
              c.lastMessage?.imdisplayname ||
              c.lastMessage?.fromDisplayNameInToken ||
              "(Unnamed chat)";
        if (!name.toLowerCase().includes(query.trim().toLowerCase())) continue;
        const time = c.lastMessage?.originalarrivaltime ?? c.lastMessage?.composetime;
        const date = time ? new Date(time) : null;
        chats.push({
          id: c.id,
          name,
          kind: c.id.startsWith("19:meeting_")
            ? "meeting"
            : c.id.includes("@unq.gbl.spaces") || c.id === "48:notes"
              ? "one_on_one"
              : "group",
          updatedAt: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null,
        });
      }
      path = data._metadata?.forwardLink;
    }
    return chats.slice(0, 50);
  }

  async messages(id: string, range?: ChatDateRange): Promise<string> {
    if (!TeamsChatId.safeParse(id).success) throw new Error("Not a Teams chat id.");
    let path: string | undefined =
      `/v1/users/ME/conversations/${encodeURIComponent(id)}/messages?pageSize=50`;
    const messages: z.infer<typeof messageSchema>[] = [];
    for (let page = 0; path && page < 40 && messages.length < 2_000; page++) {
      if (page) await this.delay(1_000);
      const data = z
        .object({ messages: z.array(messageSchema), _metadata: metadata })
        .parse(await this.get(path));
      messages.push(...data.messages);
      path = data._metadata?.backwardLink;
    }
    return messages
      .slice(0, 2_000)
      .sort((a, b) =>
        (a.originalarrivaltime ?? a.composetime ?? "").localeCompare(
          b.originalarrivaltime ?? b.composetime ?? "",
        ),
      )
      .flatMap((m) => {
        if (!m.content || !/^(?:text|richtext|richtext\/html)$/i.test(m.messagetype ?? ""))
          return [];
        const text = (
          m.messagetype?.toLowerCase() === "text" ? m.content : htmlToText(m.content).text
        )
          .replace(/\s+/g, " ")
          .trim();
        if (!text) return [];
        if (!inChatDateRange(m.originalarrivaltime ?? m.composetime, range)) return [];
        const at = (m.originalarrivaltime ?? m.composetime ?? "").slice(0, 16).replace("T", " ");
        return [`[${at}] ${m.imdisplayname || m.fromDisplayNameInToken || "Someone"}: ${text}`];
      })
      .join("\n");
  }
}
