import { describe, expect, it } from "vitest";
import {
  SelfvoiceStatus,
  Settings,
  SttQuery,
  SttResponse,
  TtsRequest,
  VoiceListResponse,
} from "../src";

describe("voice contracts", () => {
  it("round-trips and validates the cloud voice shapes", () => {
    expect(TtsRequest.parse({ text: "Done.", outputFormat: "mp3_44100_64" })).toEqual({
      text: "Done.",
      outputFormat: "mp3_44100_64",
    });
    expect(TtsRequest.safeParse({ text: "" }).success).toBe(false);
    expect(TtsRequest.safeParse({ text: "x".repeat(5_001) }).success).toBe(false);
    const voices = { voices: [{ id: "v1", name: "Ada", labels: { accent: "british" } }] };
    expect(VoiceListResponse.parse(voices)).toEqual(voices);
    expect(SttQuery.parse({ engine: "openai", language: "en" })).toEqual({
      engine: "openai",
      language: "en",
    });
    expect(SttResponse.parse({ text: "hi", language: null, engine: "elevenlabs" }).engine).toBe(
      "elevenlabs",
    );
  });

  it("accepts the local engine for transcription with its timing", () => {
    expect(SttQuery.parse({ engine: "local" })).toEqual({ engine: "local" });
    expect(SttQuery.parse({ engine: "local", projectId: "p1", sessionId: "s1" })).toEqual({
      engine: "local",
      projectId: "p1",
      sessionId: "s1",
    });
    expect(SttQuery.safeParse({ engine: "browser" }).success).toBe(false);
    const res = { text: "run the tests", language: "en", engine: "local", elapsedMs: 412.5 };
    expect(SttResponse.parse(res)).toEqual(res);
    expect(SttResponse.safeParse({ ...res, elapsedMs: -1 }).success).toBe(false);
  });

  it("round-trips the Selfvoice status", () => {
    const status = {
      supported: true,
      platform: "darwin-arm64",
      unsupportedReason: null,
      version: "1.1.3",
      language: "English",
      modelBytes: 32_166_155,
      loaded: true,
    };
    expect(SelfvoiceStatus.parse(status)).toEqual(status);
    const broken = { ...status, supported: false, unsupportedReason: "No runtime here" };
    expect(SelfvoiceStatus.parse(broken)).toEqual(broken);
    expect(SelfvoiceStatus.safeParse({ ...status, modelBytes: -1 }).success).toBe(false);
    expect(SelfvoiceStatus.safeParse({ supported: true }).success).toBe(false);
  });

  it("defaults dictation to the browser and keeps settings written for the old local engine", () => {
    const s = Settings.parse({});
    expect(s.voice.dictation.engine).toBe("browser");
    expect(s.voice.dictation).not.toHaveProperty("local");
    // A settings file from before the rename: the model choice is dropped, the engine stays.
    const old = Settings.parse({
      voice: { dictation: { engine: "local", local: { model: "small" } } },
    });
    expect(old.voice.dictation.engine).toBe("local");
    expect(old.voice.dictation).not.toHaveProperty("local");
    expect(Settings.parse(JSON.parse(JSON.stringify(old)))).toEqual(old);
    expect(Settings.safeParse({ voice: { dictation: { engine: "whisper" } } }).success).toBe(false);
  });
});
