import { TeamsSettings } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { chunkedSecret } from "../src/services/chunked-secret";
import { MemorySecretStore } from "../src/services/secrets";
import { TeamsService } from "../src/services/teams/service";
import { cacheToken, TeamsWebAuth } from "../src/services/teams/web-auth";
import { TeamsWebChat } from "../src/services/teams/web-chat";

const tenant = "11111111-2222-3333-4444-555555555555";
const jwt = `x.${Buffer.from(JSON.stringify({ tid: tenant })).toString("base64url")}.x`;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Teams web cache", () => {
  it("only pairs a live Spaces access token with the same account's refresh token", () => {
    const entries = [
      {
        credentialType: "AccessToken",
        secret: jwt,
        target: "https://api.spaces.skype.com/.default",
        expiresOn: "3600",
        homeAccountId: "one",
      },
      { credentialType: "RefreshToken", secret: "other", homeAccountId: "two" },
      { credentialType: "RefreshToken", secret: "refresh", homeAccountId: "one" },
    ];
    expect(cacheToken(entries, 0)).toEqual({
      token: jwt,
      refresh: "refresh",
      tenant,
      expires: 3_600_000,
    });
    expect(cacheToken(entries, 3_500_000)).toBeNull();
    expect(cacheToken([{ ...entries[0], secret: "not-a-jwt" }], 0)).toBeNull();
  });

  it("refreshes only the Spaces token, keeps rotated credentials, and signs out", async () => {
    const secrets = new MemorySecretStore();
    const store = chunkedSecret("teams.web", "Teams web");
    await store.write(
      secrets,
      JSON.stringify({ tenant, token: "expired", refresh: "old", expires: 0 }),
    );
    let calls = 0;
    const auth = new TeamsWebAuth(
      secrets,
      async (url, init) => {
        calls++;
        expect(new URL(url).hostname).toBe("login.microsoftonline.com");
        const body = new URLSearchParams(String(init?.body));
        expect(body.get("refresh_token")).toBe("old");
        expect(body.get("scope")).toBe("https://api.spaces.skype.com/.default offline_access");
        return json({ access_token: "new", refresh_token: "rotated", expires_in: 3600 });
      },
      () => 1_000,
    );
    expect(await Promise.all([auth.accessToken(), auth.accessToken()])).toEqual(["new", "new"]);
    expect(calls).toBe(1);
    expect(JSON.parse((await store.read(secrets)) ?? "{}").refresh).toBe("rotated");
    await auth.clear();
    expect(await auth.signedIn()).toBe(false);
  });
});

describe("Teams web chat", () => {
  it("uses the web connection for notes and exposes the transcript limitation", async () => {
    const secrets = new MemorySecretStore();
    await chunkedSecret("teams.web", "Teams web").write(
      secrets,
      JSON.stringify({ tenant, token: "spaces", refresh: null, expires: 3_600_000 }),
    );
    const service = new TeamsService({
      secrets,
      settings: () => TeamsSettings.parse({ connection: "teams_web" }),
      serverUrl: () => "http://localhost:4318",
      now: () => new Date(0),
      fetch: async (url) =>
        url.includes("authsvc")
          ? json({
              tokens: { skypeToken: "test" },
              regionGtms: { chatService: "https://au.ng.msg.teams.microsoft.com" },
            })
          : json({
              messages: [{ messagetype: "Text", content: "A personal note", imdisplayname: "Ana" }],
            }),
    });
    expect(await service.status()).toMatchObject({
      state: "connected",
      connection: "teams_web",
      transcripts: false,
    });
    expect((await service.readChat("48:notes")).text).toContain("A personal note");
    const meeting = await service.readChat("19:meeting_abc@thread.v2");
    expect(meeting.missing.join(" ")).toContain("Transcript: not available");
    await expect(service.meetings()).rejects.toThrow(/Choose the meeting under Chats/);
    await service.disconnect();
    expect(await service.status()).toMatchObject({ state: "disconnected" });
  });

  it("retries an expired chat session and reads text in chronological order", async () => {
    const calls: string[] = [];
    let authCount = 0;
    const fetch = async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${new URL(url).hostname}`);
      if (url.includes("authsvc")) {
        authCount++;
        return json({
          tokens: { skypeToken: "test" },
          regionGtms: { chatService: "https://au.ng.msg.teams.microsoft.com" },
        });
      }
      if (authCount === 1) return json({}, 401);
      return json({
        messages: [
          {
            messagetype: "RichText/Html",
            content: "<p>second &amp; more</p>",
            imdisplayname: "Ben",
            composetime: "2026-01-01T10:01:00Z",
          },
          {
            messagetype: "Text",
            content: "first",
            imdisplayname: "Ana",
            composetime: "2026-01-01T10:00:00Z",
          },
          { messagetype: "Event/Call", content: "system event" },
        ],
      });
    };
    const auth = new TeamsWebAuth(new MemorySecretStore(), fetch);
    auth.accessToken = async () => "spaces";
    const chat = new TeamsWebChat(auth, fetch, async () => {});
    expect(await chat.messages("48:notes")).toBe(
      "[2026-01-01 10:00] Ana: first\n[2026-01-01 10:01] Ben: second & more",
    );
    expect(authCount).toBe(2);
    expect(calls.every((call) => call.startsWith("GET ") || call.startsWith("POST authsvc."))).toBe(
      true,
    );
  });

  it("refuses a hostile regional host or pagination link without sending credentials to it", async () => {
    let hostileHost = true;
    const urls: string[] = [];
    const fetch = async (url: string) => {
      urls.push(url);
      if (url.includes("authsvc")) {
        return json({
          tokens: { skypeToken: "test" },
          regionGtms: {
            chatService: hostileHost
              ? "https://evil.example"
              : "https://au.ng.msg.teams.microsoft.com",
          },
        });
      }
      return json({ messages: [], _metadata: { backwardLink: "https://evil.example/steal" } });
    };
    const auth = new TeamsWebAuth(new MemorySecretStore(), fetch);
    auth.accessToken = async () => "spaces";
    const chat = new TeamsWebChat(auth, fetch, async () => {});
    await expect(chat.messages("48:notes")).rejects.toThrow(/untrusted chat service/);
    hostileHost = false;
    await expect(chat.messages("48:notes")).rejects.toThrow(/untrusted chat pagination/);
    expect(urls.every((url) => new URL(url).hostname !== "evil.example")).toBe(true);
  });

  it("filters dated messages across pages and reports missing timestamps", async () => {
    let invalid = false;
    const fetch = async (url: string) => {
      if (url.includes("authsvc")) {
        return json({
          tokens: { skypeToken: "test" },
          regionGtms: { chatService: "https://au.ng.msg.teams.microsoft.com" },
        });
      }
      if (url.includes("page=2")) {
        return json({
          messages: [
            { messagetype: "Text", content: "boundary", composetime: "2026-12-08T10:00:00Z" },
            { messagetype: "Text", content: "old", composetime: "2026-12-08T09:59:59Z" },
          ],
        });
      }
      return json({
        messages: [
          { messagetype: "Text", content: "recent", composetime: "2026-12-09T09:00:00Z" },
          ...(invalid ? [{ messagetype: "Text", content: "unknown" }] : []),
        ],
        _metadata: { backwardLink: "/v1/users/ME/conversations/48%3Anotes/messages?page=2" },
      });
    };
    const auth = new TeamsWebAuth(new MemorySecretStore(), fetch);
    auth.accessToken = async () => "spaces";
    const chat = new TeamsWebChat(auth, fetch, async () => {});
    const range = {
      since: new Date("2026-12-08T10:00:00Z"),
      until: new Date("2026-12-09T10:00:00Z"),
    };
    const text = await chat.messages("48:notes", range);
    expect(text).toContain("boundary");
    expect(text).toContain("recent");
    expect(text).not.toContain("old");
    expect(await chat.messages("48:notes")).toContain("old");
    invalid = true;
    await expect(chat.messages("48:notes", range)).rejects.toThrow(/no valid timestamp/);
  });
});
