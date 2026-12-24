/**
 * The seam between CodeFactory and the speech runtime (§11.3). The service only talks to these
 * interfaces, so tests inject a fake runtime and never load native code.
 */

export interface SelfvoiceTranscription {
  text: string;
  /** Detected (or forced) language code, when the runtime reports one. */
  language: string | null;
}

/** A loaded model. One transcription runs at a time; the service queues them. */
export interface SelfvoiceModel {
  /**
   * `pcm`: mono 16-bit little-endian samples at 16 kHz. `language`: a code or `auto`. `prompt`:
   * a hint the model reads before the audio, such as the project's words (`project-words.ts`).
   */
  transcribe(
    pcm: ArrayBuffer,
    opts: { language: string; prompt?: string; signal?: AbortSignal },
  ): Promise<SelfvoiceTranscription>;
  release(): Promise<void>;
}

export interface SelfvoiceRuntime {
  loadModel(modelPath: string): Promise<SelfvoiceModel>;
}

/** Load the runtime from the bundled addon file. */
export type LoadSelfvoiceRuntime = (addonPath: string) => Promise<SelfvoiceRuntime>;

/** The parts of the speech runtime Node-API addon CodeFactory uses. */
interface NativeContext {
  transcribeData(
    audio: ArrayBuffer,
    options: { language: string; prompt?: string },
  ): {
    stop: () => Promise<void>;
    promise: Promise<{ result: string; language?: string; isAborted: boolean }>;
  };
  release(): Promise<void>;
}
type NativeContextCtor = new (options: { filePath: string; useGpu: boolean }) => NativeContext;

/** An addon is loaded once per process; loading the same file twice is not allowed. */
const loaded = new Map<string, NativeContextCtor>();

function loadAddon(addonPath: string): NativeContextCtor {
  const cached = loaded.get(addonPath);
  if (cached) return cached;
  const mod: { exports: { WhisperContext?: unknown } } = { exports: {} };
  process.dlopen(mod, addonPath);
  const ctor = mod.exports.WhisperContext;
  if (typeof ctor !== "function") throw new Error(`${addonPath} is not a Selfvoice runtime`);
  loaded.set(addonPath, ctor as NativeContextCtor);
  return ctor as NativeContextCtor;
}

/** The real runtime: the Node-API addon, loaded in the server process. */
export const loadNativeRuntime: LoadSelfvoiceRuntime = async (addonPath) => {
  const Context = loadAddon(addonPath);
  return {
    async loadModel(modelPath) {
      // Uses the GPU where the build has one (Metal on Apple silicon), else the CPU.
      const ctx = new Context({ filePath: modelPath, useGpu: true });
      return {
        async transcribe(pcm, { language, prompt, signal }) {
          const job = ctx.transcribeData(pcm, prompt ? { language, prompt } : { language });
          const stop = () => void job.stop();
          signal?.addEventListener("abort", stop, { once: true });
          try {
            const result = await job.promise;
            if (result.isAborted) throw new Error("Transcription was cancelled");
            return { text: result.result, language: result.language || null };
          } finally {
            signal?.removeEventListener("abort", stop);
          }
        },
        release: () => ctx.release(),
      };
    },
  };
};
