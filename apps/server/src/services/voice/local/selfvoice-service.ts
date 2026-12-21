import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { SelfvoiceStatus, SttResponse } from "@codefactory/contracts";
import { errorMessage, ServiceError } from "../../errors";
import {
  currentPlatform,
  fastRuntimeFile,
  findVoiceDir,
  MODEL_FILE,
  runtimeFile,
  SELFVOICE_LANGUAGE,
  SELFVOICE_MODEL_BYTES,
  SELFVOICE_PLATFORMS,
  SELFVOICE_RUNTIME_VERSION,
} from "./catalog";
import { type LoadSelfvoiceRuntime, loadNativeRuntime, type SelfvoiceModel } from "./runtime";
import { parseWav } from "./wav";

export interface SelfvoiceServiceDeps {
  /** The folder with the bundled model and runtimes (default: found next to the code). */
  voiceDir?: string;
  /** Overridable for tests. */
  platform?: string;
  /** Size the model file must have (tests use a tiny fixture). */
  modelBytes?: number;
  loadRuntime?: LoadSelfvoiceRuntime;
  /** Unload the model after this long without use (default an hour). */
  idleUnloadMs?: number;
  log?: (message: string) => void;
}

/** Strip non-speech markers such as `[BLANK_AUDIO]` or `(silence)`. */
export function cleanTranscript(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\((?:silence|blank[ _]audio|music|inaudible|noise)[^)]*\)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function fileSize(path: string): number | null {
  try {
    return statSync(path).size;
  } catch {
    return null;
  }
}

/** Why the bundled runtime cannot load on this Linux (it needs glibc 2.34 or newer). */
function linuxProblem(): string | null {
  const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } };
  const glibc = report?.header?.glibcVersionRuntime;
  if (!glibc) return "Selfvoice needs a glibc-based Linux (musl is not supported)";
  const [major = 0, minor = 0] = glibc.split(".").map(Number);
  return major > 2 || (major === 2 && minor >= 34)
    ? null
    : `Selfvoice needs glibc 2.34 or newer (this system has ${glibc})`;
}

/**
 * Selfvoice (§11.3): English dictation on this machine, with a speech runtime and model that
 * ship inside CodeFactory. Nothing is downloaded. Transcribes uploaded WAV audio in the server
 * process and unloads the model after a quiet spell.
 */
export class SelfvoiceService {
  private readonly platform: string;
  private readonly voiceDir: string | null;
  private readonly modelBytes: number;
  private readonly problem: string | null;
  private loaded: SelfvoiceModel | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private idleTimer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: SelfvoiceServiceDeps = {}) {
    this.platform = deps.platform ?? currentPlatform();
    this.voiceDir = findVoiceDir(deps.voiceDir);
    this.modelBytes = deps.modelBytes ?? SELFVOICE_MODEL_BYTES;
    this.problem = this.findProblem();
  }

  private findProblem(): string | null {
    if (!(SELFVOICE_PLATFORMS as readonly string[]).includes(this.platform)) {
      return `No Selfvoice runtime for ${this.platform}`;
    }
    if (!this.deps.platform && process.platform === "linux") {
      const linux = linuxProblem();
      if (linux) return linux;
    }
    if (!this.voiceDir) return "Selfvoice's files are missing from this installation";
    if (!existsSync(runtimeFile(this.voiceDir, this.platform))) {
      return `Selfvoice's runtime for ${this.platform} is missing from this installation`;
    }
    return fileSize(this.modelPath) === this.modelBytes
      ? null
      : "Selfvoice's speech model is missing or damaged in this installation";
  }

  private get modelPath(): string {
    return join(this.voiceDir ?? "", MODEL_FILE);
  }

  status(): SelfvoiceStatus {
    return {
      supported: this.problem === null,
      platform: this.platform,
      unsupportedReason: this.problem,
      version: SELFVOICE_RUNTIME_VERSION,
      language: SELFVOICE_LANGUAGE,
      modelBytes: this.modelBytes,
    };
  }

  /** Transcribe a WAV upload. Selfvoice only understands English, so the language is fixed. */
  async transcribe(audio: Uint8Array, opts: { signal?: AbortSignal } = {}): Promise<SttResponse> {
    if (this.problem) throw new ServiceError(409, "unsupported_platform", this.problem);
    const { pcm } = parseWav(audio);
    return this.serially(async () => {
      const queued = performance.now();
      const model = await this.model();
      const started = performance.now();
      try {
        const result = await model.transcribe(pcm, { language: "en", signal: opts.signal });
        const elapsedMs = Math.round(performance.now() - started);
        this.deps.log?.(
          `Selfvoice: ${Math.round(pcm.byteLength / 32_000)} s of audio, ${elapsedMs} ms to transcribe, ${Math.round(started - queued)} ms loading the model`,
        );
        return {
          text: cleanTranscript(result.text),
          language: "en",
          engine: "local" as const,
          elapsedMs,
        };
      } catch (error) {
        if (opts.signal?.aborted) throw new ServiceError(400, "aborted", "Cancelled");
        throw new ServiceError(500, "transcription_failed", errorMessage(error));
      } finally {
        this.armIdleUnload();
      }
    });
  }

  /** Load the model ahead of the first clip, so dictation doesn't pay for it. Never throws. */
  async warmUp(): Promise<void> {
    if (this.problem) return;
    await this.serially(async () => {
      const started = performance.now();
      try {
        await this.model();
        this.deps.log?.(`Selfvoice warmed up in ${Math.round(performance.now() - started)} ms`);
      } catch (error) {
        this.deps.log?.(`Selfvoice warm-up failed: ${errorMessage(error)}`);
      } finally {
        this.armIdleUnload();
      }
    });
  }

  /** Free the model (server shutdown). */
  async stop(): Promise<void> {
    await this.serially(() => this.unload());
  }

  private serially<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  private async model(): Promise<SelfvoiceModel> {
    clearTimeout(this.idleTimer);
    if (this.loaded) return this.loaded;
    const load = this.deps.loadRuntime ?? loadNativeRuntime;
    const fast = fastRuntimeFile(this.voiceDir ?? "", this.platform);
    if (existsSync(fast)) {
      try {
        this.loaded = await (await load(fast)).loadModel(this.modelPath);
        this.deps.log?.("Selfvoice model loaded (Vulkan engine)");
        return this.loaded;
      } catch (error) {
        this.deps.log?.(
          `Selfvoice's Vulkan engine didn't load, using the standard one: ${errorMessage(error)}`,
        );
      }
    }
    const runtime = await load(runtimeFile(this.voiceDir ?? "", this.platform));
    this.loaded = await runtime.loadModel(this.modelPath);
    this.deps.log?.("Selfvoice model loaded (standard engine)");
    return this.loaded;
  }

  private armIdleUnload(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(
      () => void this.serially(() => this.unload()),
      this.deps.idleUnloadMs ?? 60 * 60_000,
    );
    this.idleTimer.unref();
  }

  private async unload(): Promise<void> {
    clearTimeout(this.idleTimer);
    const current = this.loaded;
    this.loaded = null;
    await current?.release().catch(() => {});
  }
}
