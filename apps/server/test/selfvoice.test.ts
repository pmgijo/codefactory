import { existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ServiceError } from "../src/services/errors";
import {
  fastRuntimeFile,
  findVoiceDir,
  MODEL_FILE,
  runtimeFile,
  SELFVOICE_MODEL_BYTES,
  SELFVOICE_PLATFORMS,
} from "../src/services/voice/local/catalog";
import type { LoadSelfvoiceRuntime } from "../src/services/voice/local/runtime";
import { cleanTranscript, SelfvoiceService } from "../src/services/voice/local/selfvoice-service";
import { parseWav } from "../src/services/voice/local/wav";
import { makeWav } from "./support/make-wav";
import { removeTree } from "./support/remove-tree";

/** A fake runtime that records what it loaded and echoes what it heard. */
function fakeRuntime(calls: string[]): LoadSelfvoiceRuntime {
  return async (addonPath) => {
    calls.push(`runtime:${addonPath.split(/[\\/]/).slice(-2).join("/")}`);
    return {
      async loadModel(modelPath) {
        calls.push(`load:${modelPath.split(/[\\/]/).pop()}`);
        return {
          async transcribe(pcm, { language }) {
            calls.push(`transcribe:${language}`);
            return { text: ` [BLANK_AUDIO] heard ${pcm.byteLength} bytes `, language: null };
          },
          async release() {
            calls.push("release");
          },
        };
      },
    };
  };
}

describe("Selfvoice service", () => {
  let dir: string;
  let calls: string[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "codefactory-selfvoice-"));
    calls = [];
  });
  afterEach(() => removeTree(dir));

  /** A voice folder with a tiny model and a runtime for each of `platforms`. */
  const voiceFolder = (platforms: string[] = ["linux-x64"]) => {
    const voice = join(dir, "voice");
    mkdirSync(voice, { recursive: true });
    writeFileSync(join(voice, MODEL_FILE), Buffer.alloc(1_000));
    for (const platform of platforms) {
      mkdirSync(join(voice, "runtime", platform), { recursive: true });
      writeFileSync(runtimeFile(voice, platform), "fake addon");
    }
    return voice;
  };
  const service = (voice: string, platform = "linux-x64", modelBytes = 1_000) =>
    new SelfvoiceService({
      voiceDir: voice,
      platform,
      modelBytes,
      loadRuntime: fakeRuntime(calls),
    });

  it("ships the model and a runtime for all six platforms in this repository", () => {
    const voice = findVoiceDir();
    expect(voice).not.toBeNull();
    expect(statSync(join(voice as string, MODEL_FILE)).size).toBe(SELFVOICE_MODEL_BYTES);
    expect([...SELFVOICE_PLATFORMS].sort()).toEqual([
      "darwin-arm64",
      "darwin-x64",
      "linux-arm64",
      "linux-x64",
      "win32-arm64",
      "win32-x64",
    ]);
    for (const platform of SELFVOICE_PLATFORMS) {
      expect(existsSync(runtimeFile(voice as string, platform))).toBe(true);
    }
  });

  it("is ready when the bundled files are there, with nothing to download", () => {
    expect(service(voiceFolder()).status()).toMatchObject({
      supported: true,
      platform: "linux-x64",
      unsupportedReason: null,
      language: "English",
      modelBytes: 1_000,
    });
  });

  it("says why it cannot run: unknown platform, missing runtime, damaged model", () => {
    const voice = voiceFolder();
    expect(service(voice, "plan9-x64").status()).toMatchObject({
      supported: false,
      unsupportedReason: expect.stringMatching(/plan9-x64/),
    });
    expect(service(voice, "darwin-arm64").status().unsupportedReason).toMatch(
      /runtime for darwin-arm64 is missing/,
    );
    expect(service(voice, "linux-x64", 2_000).status().unsupportedReason).toMatch(
      /model is missing or damaged/,
    );
    const empty = join(dir, "empty");
    mkdirSync(empty);
    const none = new SelfvoiceService({ voiceDir: empty, platform: "linux-x64" });
    expect(none.status().unsupportedReason).toBeTruthy();
  });

  it("refuses to transcribe when it is not ready", async () => {
    const svc = service(voiceFolder(), "plan9-x64");
    await expect(svc.transcribe(makeWav({ seconds: 1 }))).rejects.toMatchObject({
      status: 409,
      code: "unsupported_platform",
    });
  });

  it("transcribes WAV in English, loading the model once and releasing it on stop", async () => {
    const svc = service(voiceFolder());
    const res = await svc.transcribe(makeWav({ seconds: 1 }));
    expect(res).toMatchObject({ text: "heard 32000 bytes", language: "en", engine: "local" });
    expect(res.elapsedMs).toBeGreaterThanOrEqual(0);
    await svc.transcribe(makeWav({ seconds: 1 }));
    expect(calls).toEqual([
      "runtime:linux-x64/selfvoice.node",
      `load:${MODEL_FILE}`,
      "transcribe:en",
      "transcribe:en",
    ]);
    await svc.unload();
    expect(calls.at(-1)).toBe("release");
  });

  it("uses the Vulkan engine where it loads, and the standard one when it doesn't", async () => {
    const voice = voiceFolder(["win32-x64"]);
    writeFileSync(fastRuntimeFile(voice, "win32-x64"), "fake addon");
    const logs: string[] = [];
    const run = async (loadRuntime: LoadSelfvoiceRuntime) => {
      logs.length = 0;
      const svc = new SelfvoiceService({
        voiceDir: voice,
        platform: "win32-x64",
        modelBytes: 1_000,
        loadRuntime,
        log: (m) => logs.push(m),
      });
      await svc.transcribe(makeWav({ seconds: 1 }));
      await svc.unload();
    };

    await run(fakeRuntime(calls));
    expect(calls[0]).toBe("runtime:win32-x64/selfvoice-vulkan.node");
    expect(logs[0]).toBe("Selfvoice model loaded (Vulkan engine)");

    calls.length = 0;
    const real = fakeRuntime(calls);
    await run(async (path) => {
      if (path.endsWith("selfvoice-vulkan.node")) throw new Error("vulkan-1.dll not found");
      return real(path);
    });
    expect(calls[0]).toBe("runtime:win32-x64/selfvoice.node");
    expect(logs.slice(0, 2)).toEqual([
      "Selfvoice's Vulkan engine didn't load, using the standard one: vulkan-1.dll not found",
      "Selfvoice model loaded (standard engine)",
    ]);
    expect(logs[2]).toMatch(
      /^Selfvoice: 1 s of audio, \d+ ms to transcribe, \d+ ms loading the model$/,
    );
  });

  it("warms up by loading the model once, and never throws when it can't", async () => {
    const svc = service(voiceFolder());
    expect(svc.status().loaded).toBe(false);
    await svc.warmUp();
    expect(svc.status().loaded).toBe(true);
    await svc.transcribe(makeWav({ seconds: 1 }));
    expect(calls.filter((c) => c.startsWith("load:"))).toHaveLength(1);
    await svc.unload();

    const broken = new SelfvoiceService({
      voiceDir: voiceFolder(),
      platform: "linux-x64",
      modelBytes: 1_000,
      loadRuntime: async () => {
        throw new Error("no runtime");
      },
    });
    await expect(broken.warmUp()).resolves.toBeUndefined();
    await broken.unload();
  });

  it("validates uploaded audio before transcribing", () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (error) {
        return error instanceof ServiceError ? `${error.status} ${error.code}` : String(error);
      }
      return "ok";
    };
    expect(code(() => parseWav(makeWav({ seconds: 2 })))).toBe("ok");
    expect(parseWav(makeWav({ seconds: 2 })).durationSec).toBe(2);
    expect(code(() => parseWav(new Uint8Array()))).toBe("400 empty_audio");
    expect(code(() => parseWav(Buffer.from("OggS fake webm audio data....")))).toBe(
      "415 unsupported_audio",
    );
    expect(code(() => parseWav(makeWav({ channels: 2 })))).toBe("415 unsupported_audio");
    expect(code(() => parseWav(makeWav({ rate: 44_100 })))).toBe("415 unsupported_audio");
    expect(code(() => parseWav(makeWav({ bits: 8 })))).toBe("415 unsupported_audio");
    expect(code(() => parseWav(makeWav({ seconds: 121 })))).toBe("413 audio_too_long");
    expect(code(() => parseWav(makeWav({ seconds: 0.05 })))).toBe("400 empty_audio");
    // A writer that left the data size open: whole samples up to the end are used.
    const open = makeWav({ seconds: 1 });
    open.writeUInt32LE(0xffffffff, 40);
    expect(parseWav(Buffer.concat([open, Buffer.from([1])])).pcm.byteLength).toBe(32_000);
  });

  it("drops non-speech markers from the transcript", () => {
    expect(cleanTranscript(" [BLANK_AUDIO] ")).toBe("");
    expect(cleanTranscript("(silence) Run the  tests [Music] again.")).toBe("Run the tests again.");
  });
});
