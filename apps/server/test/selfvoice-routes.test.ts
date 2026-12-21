import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SelfvoiceStatus, SttResponse } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type RunningServer, startServer } from "../src";
import { MODEL_FILE, runtimeFile } from "../src/services/voice/local/catalog";
import { makeWav } from "./support/make-wav";
import { removeTree } from "./support/remove-tree";

const TOKEN = "e".repeat(64);
let home: string;
let voice: string;
const servers: RunningServer[] = [];

/** A server whose Selfvoice files are in `voice`, with a fake speech runtime. */
async function start(): Promise<RunningServer> {
  const server = await startServer({
    port: 0,
    dataDir: join(home, `data-${servers.length}`),
    token: TOKEN,
    runner: false,
    secrets: "memory",
    checkSetupOnStart: false,
    userHome: home,
    selfvoice: {
      voiceDir: voice,
      platform: "linux-x64",
      modelBytes: 2_000,
      loadRuntime: async () => ({
        loadModel: async () => ({
          transcribe: async (pcm) => ({
            text: `${pcm.byteLength / 32_000}s of speech`,
            language: "en",
          }),
          release: async () => {},
        }),
      }),
    },
  });
  servers.push(server);
  return server;
}

const call = (server: RunningServer, method: string, path: string, body?: unknown) =>
  fetch(`${server.url}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const stt = (server: RunningServer, query: string, body: RequestInit["body"], type?: string) =>
  fetch(`${server.url}/api/stt${query}`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, ...(type ? { "content-type": type } : {}) },
    body,
  });

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "codefactory-selfvoice-routes-"));
  voice = join(home, "voice");
  mkdirSync(voice, { recursive: true });
  writeFileSync(join(voice, MODEL_FILE), Buffer.alloc(2_000));
});
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
  removeTree(home);
});

describe("Selfvoice routes", () => {
  it("says why Selfvoice can't run, refuses audio, and has no download endpoints", async () => {
    const server = await start();
    const status = SelfvoiceStatus.parse(await (await call(server, "GET", "/voice/local")).json());
    expect(status).toMatchObject({ platform: "linux-x64", language: "English", modelBytes: 2_000 });
    expect(status.supported).toBe(false);
    expect(status.unsupportedReason).toMatch(/runtime for linux-x64 is missing/);
    expect((await call(server, "POST", "/voice/local/models/tiny.en/download")).status).toBe(404);
    expect((await call(server, "DELETE", "/voice/local/models/tiny.en")).status).toBe(404);
    const blocked = await stt(server, "?engine=local", makeWav({ seconds: 1 }), "audio/wav");
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ error: { code: "unsupported_platform" } });
  });

  it("transcribes WAV uploads in English when the files are in place", async () => {
    mkdirSync(join(voice, "runtime", "linux-x64"), { recursive: true });
    writeFileSync(runtimeFile(voice, "linux-x64"), "addon");
    const server = await start();
    const status = SelfvoiceStatus.parse(await (await call(server, "GET", "/voice/local")).json());
    expect(status).toMatchObject({ supported: true, unsupportedReason: null });

    // The configured engine is used when the request names none.
    await call(server, "PATCH", "/settings", { voice: { dictation: { engine: "local" } } });
    const res = await stt(server, "", makeWav({ seconds: 2 }), "audio/wav");
    expect(res.status).toBe(200);
    const body = SttResponse.parse(await res.json());
    expect(body).toMatchObject({ text: "2s of speech", language: "en", engine: "local" });
    expect(body.elapsedMs).toBeGreaterThanOrEqual(0);

    const form = new FormData();
    form.append("file", new Blob([makeWav({ seconds: 1 })], { type: "audio/wav" }), "clip.wav");
    const multipart = SttResponse.parse(await (await stt(server, "?engine=local", form)).json());
    expect(multipart.text).toBe("1s of speech");

    const webm = await stt(server, "?engine=local", Buffer.from("not a wav"), "audio/webm");
    expect(webm.status).toBe(415);
    expect(await webm.json()).toMatchObject({ error: { code: "unsupported_audio" } });
    expect((await stt(server, "?engine=local", makeWav({ channels: 2 }), "audio/wav")).status).toBe(
      415,
    );
    expect(
      (await stt(server, "?engine=local", makeWav({ seconds: 125 }), "audio/wav")).status,
    ).toBe(413);

    // The model stays loaded until unloaded, or until another engine is chosen.
    const loaded = async () =>
      SelfvoiceStatus.parse(await (await call(server, "GET", "/voice/local")).json()).loaded;
    expect(await loaded()).toBe(true);
    const unloaded = await call(server, "POST", "/voice/local/unload");
    expect(SelfvoiceStatus.parse(await unloaded.json()).loaded).toBe(false);
    await stt(server, "?engine=local", makeWav({ seconds: 1 }), "audio/wav");
    expect(await loaded()).toBe(true);
    await call(server, "PATCH", "/settings", { voice: { dictation: { engine: "browser" } } });
    await vi.waitFor(async () => expect(await loaded()).toBe(false));
  });
});
