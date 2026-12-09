import { TeamsSettings } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { MemorySecretStore } from "../src/services/secrets";
import { chatName, matchChats } from "../src/services/teams/chats";
import { chatIdFromJoinUrl, chatLines, Graph, GraphError } from "../src/services/teams/graph";
import type { FetchLike } from "../src/services/teams/oauth";
import { TeamsOAuth } from "../src/services/teams/oauth";
import { TeamsService } from "../src/services/teams/service";

const settings = TeamsSettings.parse({
  tenantId: "acme.com",
  clientId: "11111111-2222-3333-4444-555555555555",
});
const REDIRECT = "http://localhost:4318/api/teams/callback";
const JOIN =
  "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc123%40thread.v2/0?context=%7b%7d";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A scripted Microsoft: each request is answered by the first route whose test matches its URL. */
function scripted(routes: [RegExp, (url: string, init?: RequestInit) => Response][]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const route = routes.find(([re]) => re.test(url));
    if (!route) throw new Error(`unexpected request ${url}`);
    return route[1](url, init);
  };
  return { fetch, calls };
}

const tokenAnswer = (n: number, scope = "Chat.Read OnlineMeetingTranscript.Read.All") =>
  json({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 3600, scope });

/** Sign `oauth` in through the scripted token endpoint, as the callback would. */
async function signIn(oauth: TeamsOAuth) {
  const url = new URL(oauth.begin(settings, REDIRECT));
  await oauth.finish("the-code", url.searchParams.get("state") ?? undefined);
  return url;
}

describe("Teams sign-in", () => {
  it("asks Microsoft with PKCE and keeps the tokens only for the sign-in it started", async () => {
    const ms = scripted([[/oauth2\/v2\.0\/token$/, () => tokenAnswer(1)]]);
    const oauth = new TeamsOAuth(new MemorySecretStore(), ms.fetch);

    const started = new URL(oauth.begin(settings, REDIRECT));
    expect(started.origin + started.pathname).toBe(
      "https://login.microsoftonline.com/acme.com/oauth2/v2.0/authorize",
    );
    expect(started.searchParams.get("code_challenge_method")).toBe("S256");
    expect(started.searchParams.get("redirect_uri")).toBe(REDIRECT);
    expect(started.searchParams.get("scope")).toContain("OnlineMeetingTranscript.Read.All");

    await expect(oauth.finish("the-code", "someone-elses-state")).rejects.toThrow(/wasn't started/);
    await oauth.finish("the-code", started.searchParams.get("state") ?? undefined);
    expect(await oauth.accessToken(settings)).toBe("access-1");

    const form = new URLSearchParams(String(ms.calls[0]?.init?.body));
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(form.has("client_secret")).toBe(false);
    // The state is used up: the same callback can't finish a second time.
    await expect(
      oauth.finish("the-code", started.searchParams.get("state") ?? undefined),
    ).rejects.toThrow();
  });

  it("refreshes a token about to run out, keeps the refresh token, and forgets it for another app", async () => {
    let now = 1_000_000;
    let n = 0;
    const ms = scripted([
      [
        /oauth2\/v2\.0\/token$/,
        () =>
          ++n === 1
            ? tokenAnswer(1)
            : json({ access_token: "access-2", expires_in: 3600, scope: "Chat.Read" }),
      ],
    ]);
    const secrets = new MemorySecretStore();
    const oauth = new TeamsOAuth(secrets, ms.fetch, () => now);
    await signIn(oauth);

    now += 59 * 60_000;
    expect(await oauth.accessToken(settings)).toBe("access-2");
    const refresh = new URLSearchParams(String(ms.calls[1]?.init?.body));
    expect(refresh.get("grant_type")).toBe("refresh_token");
    expect(refresh.get("refresh_token")).toBe("refresh-1");

    // A new instance reads the keychain: the old refresh token was kept.
    const again = new TeamsOAuth(secrets, ms.fetch, () => now);
    expect(await again.signedIn(settings)).toBe(true);
    const other = { ...settings, clientId: "99999999-2222-3333-4444-555555555555" };
    expect(await again.signedIn(other)).toBe(false);
  });
});

describe("Teams meetings", () => {
  it("finds the chat in a classic join link, and none in a newer one", () => {
    expect(chatIdFromJoinUrl(JOIN)).toBe("19:meeting_abc123@thread.v2");
    expect(chatIdFromJoinUrl("https://teams.microsoft.com/meet/123456789?p=abc")).toBeNull();
  });

  it("turns chat messages into dated lines, oldest first, without system messages", () => {
    const text = chatLines([
      {
        messageType: "message",
        createdDateTime: "2026-12-03T14:05:00Z",
        from: { user: { displayName: "Ben" } },
        body: { contentType: "html", content: "<p>and it should be <b>fast</b></p>" },
      },
      { messageType: "systemEventMessage", createdDateTime: "2026-12-03T14:00:00Z" },
      {
        messageType: "message",
        createdDateTime: "2026-12-03T14:02:00Z",
        from: { user: { displayName: "Ana" } },
        body: { contentType: "text", content: "Checkout must take Apple Pay." },
      },
      {
        messageType: "message",
        createdDateTime: "2026-12-03T14:03:00Z",
        deletedDateTime: "2026-12-03T14:04:00Z",
        body: { contentType: "text", content: "deleted" },
      },
    ]);
    expect(text).toBe(
      "[2026-12-03 14:02] Ana: Checkout must take Apple Pay.\n[2026-12-03 14:05] Ben: and it should be fast",
    );
  });

  it("never follows a next-page link to another host with the token", async () => {
    const ms = scripted([
      [/\/me\/events/, () => json({ value: [], "@odata.nextLink": "https://evil.example/steal" })],
    ]);
    const graph = new Graph(ms.fetch, async () => "token");
    await expect(graph.all("/me/events", 100)).rejects.toBeInstanceOf(GraphError);
    expect(ms.calls.map((c) => new URL(c.url).host)).toEqual(["graph.microsoft.com"]);
  });

  it("reads the transcript and the chat, and says what it couldn't read", async () => {
    const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n<v Ana Lee>We need Apple Pay.</v>\n";
    const routes: [RegExp, (url: string) => Response][] = [
      [/oauth2\/v2\.0\/token$/, () => tokenAnswer(1)],
      [
        /\/me\/onlineMeetings\?/,
        () =>
          json({
            value: [
              {
                id: "MSo1",
                subject: "Checkout workshop",
                startDateTime: "2026-12-03T14:00:00Z",
                chatInfo: { threadId: "19:meeting_abc123@thread.v2" },
              },
            ],
          }),
      ],
      [/\/transcripts\/t1\/content/, () => new Response(vtt)],
      [/\/transcripts$/, () => json({ value: [{ id: "t1", createdDateTime: "2026-12-03" }] })],
      [
        /\/chats\/19%3Ameeting_abc123%40thread\.v2\/messages/,
        () =>
          json({
            value: [
              {
                messageType: "message",
                createdDateTime: "2026-12-03T14:02:00Z",
                from: { user: { displayName: "Ben" } },
                body: { contentType: "text", content: "Fast, please" },
              },
            ],
          }),
      ],
    ];
    const ms = scripted(routes);
    const service = new TeamsService({
      secrets: new MemorySecretStore(),
      settings: () => settings,
      serverUrl: () => "http://localhost:4318",
      fetch: ms.fetch,
    });
    await signIn(service.oauth);

    const read = await service.readMeeting(JOIN);
    expect(read.title).toBe("Checkout workshop (2026-12-03)");
    expect(read.text).toContain("## Transcript");
    expect(read.text).toContain("Ana Lee: We need Apple Pay.");
    expect(read.text).toContain("[2026-12-03 14:02] Ben: Fast, please");
    expect(read.missing).toEqual([]);
    // Every Graph call carried the token, and only to Graph.
    for (const call of ms.calls.filter((c) => c.url.includes("graph.microsoft.com"))) {
      const headers = (call.init?.headers ?? {}) as Record<string, string>;
      expect(headers.authorization).toBe("Bearer access-1");
    }

    // Transcripts refused (no admin consent): the chat is still read, and the gap is said.
    routes.unshift([/\/transcripts$/, () => json({ error: { message: "Forbidden" } }, 403)]);
    const partial = await service.readMeeting(JOIN);
    expect(partial.text).toContain("Fast, please");
    expect(partial.text).not.toContain("## Transcript");
    expect(partial.missing.join(" ")).toMatch(/admin may need to grant consent/);
  });
});

describe("Teams chats", () => {
  const chats = [
    {
      id: "19:squad@thread.v2",
      topic: "Checkout squad",
      chatType: "group",
      lastUpdatedDateTime: "2026-12-05T10:00:00Z",
    },
    {
      id: "19:aaa_bbb@unq.gbl.spaces",
      topic: null,
      chatType: "oneOnOne",
      lastUpdatedDateTime: "2026-12-06T10:00:00Z",
      members: [{ displayName: "Ana Lee" }, { displayName: "You" }],
    },
    { id: "not-a-chat-id", topic: "Checkout spam", chatType: "group" },
  ];

  it("finds chats by topic or by a member's name, most recent first", () => {
    expect(matchChats(chats, "checkout").map((c) => c.name)).toEqual(["Checkout squad"]);
    expect(matchChats(chats, "ana")).toEqual([
      {
        id: "19:aaa_bbb@unq.gbl.spaces",
        name: "Ana Lee, You",
        kind: "one_on_one",
        updatedAt: "2026-12-06T10:00:00.000Z",
      },
    ]);
    expect(matchChats(chats, "").map((c) => c.id)).toEqual([
      "19:aaa_bbb@unq.gbl.spaces",
      "19:squad@thread.v2",
    ]);
    expect(chatName({ id: "x", members: [] })).toBe("(Unnamed chat)");
  });

  it("reads a chat by id, and refuses an id that isn't a chat", async () => {
    const ms = scripted([
      [/oauth2\/v2\.0\/token$/, () => tokenAnswer(1)],
      [
        /\/chats\/[^/]+\/messages/,
        () =>
          json({
            value: [
              {
                messageType: "message",
                createdDateTime: "2026-12-06T09:12:00Z",
                from: { user: { displayName: "Ana Lee" } },
                body: { contentType: "text", content: "Apple Pay first" },
              },
            ],
          }),
      ],
      [/\/chats\/[^/?]+\?/, () => json({ id: "19:squad@thread.v2", topic: "Checkout squad" })],
    ]);
    const service = new TeamsService({
      secrets: new MemorySecretStore(),
      settings: () => settings,
      serverUrl: () => "http://localhost:4318",
      fetch: ms.fetch,
    });
    await signIn(service.oauth);
    const read = await service.readChat("19:squad@thread.v2");
    expect(read).toMatchObject({ title: "Checkout squad" });
    expect(read.text).toContain("[2026-12-06 09:12] Ana Lee: Apple Pay first");
    await expect(service.readChat("../me/messages")).rejects.toThrow(/Not a Teams chat id/);
  });

  it("filters registered-app chat messages by a rolling date interval", async () => {
    const messages = [
      {
        messageType: "message",
        createdDateTime: "2026-12-08T10:00:00Z",
        body: { content: "boundary" },
      },
      { messageType: "message", createdDateTime: "2026-12-08T09:59:59Z", body: { content: "old" } },
      {
        messageType: "message",
        createdDateTime: "2026-12-09T10:00:01Z",
        body: { content: "future" },
      },
      {
        messageType: "message",
        createdDateTime: "2026-12-09T09:00:00Z",
        body: { content: "recent" },
      },
    ];
    const ms = scripted([
      [/oauth2\/v2\.0\/token$/, () => tokenAnswer(1)],
      [/\/messages/, () => json({ value: messages })],
      [/\/chats\/[^/?]+\?/, () => json({ id: "19:squad@thread.v2", topic: "Squad" })],
    ]);
    const service = new TeamsService({
      secrets: new MemorySecretStore(),
      settings: () => settings,
      serverUrl: () => "http://localhost:4318",
      fetch: ms.fetch,
      now: () => new Date("2026-12-09T10:00:00Z"),
    });
    await signIn(service.oauth);
    const filtered = await service.readChat("19:squad@thread.v2", 1);
    expect(filtered.text).toContain("2026-12-08T10:00:00.000Z");
    expect(filtered.text).toContain("boundary");
    expect(filtered.text).toContain("recent");
    expect(filtered.text).not.toContain("old");
    expect(filtered.text).not.toContain("future");
    expect((await service.readChat("19:squad@thread.v2")).text).toContain("old");
    messages.push({
      messageType: "message",
      createdDateTime: "invalid",
      body: { content: "unknown" },
    });
    await expect(service.readChat("19:squad@thread.v2", 1)).rejects.toThrow(/no valid timestamp/);
  });
});
