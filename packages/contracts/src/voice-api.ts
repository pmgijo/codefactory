import { z } from "zod";

/**
 * Voice engines on the server (§11.3). The browser's speech APIs stay the default; these
 * routes proxy ElevenLabs (text to speech, Scribe) and OpenAI (transcription) with API keys
 * from the OS keychain, so keys never reach the browser, and run Selfvoice, the speech
 * recognition that ships with CodeFactory.
 */

/** ElevenLabs MP3 output formats (`codec_sampleRate_bitrate`). */
export const TtsOutputFormat = z.enum([
  "mp3_22050_32",
  "mp3_44100_64",
  "mp3_44100_128",
  "mp3_44100_192",
]);
export type TtsOutputFormat = z.infer<typeof TtsOutputFormat>;

/**
 * `POST /api/tts`: streams `audio/mpeg`. `voiceId` defaults to
 * `settings.voice.readAloud.voice`, then a stock voice; `modelId` to a low-latency model.
 */
export const TtsRequest = z.object({
  text: z.string().min(1).max(5_000),
  voiceId: z.string().min(1).max(100).optional(),
  modelId: z.string().min(1).max(100).optional(),
  outputFormat: TtsOutputFormat.optional(),
});
export type TtsRequest = z.infer<typeof TtsRequest>;

/** One ElevenLabs voice for the voice picker. */
export const VoiceInfo = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string().optional(),
  description: z.string().optional(),
  previewUrl: z.string().optional(),
  labels: z.record(z.string(), z.string()).optional(),
});
export type VoiceInfo = z.infer<typeof VoiceInfo>;

/** `GET /api/voice/voices`. */
export const VoiceListResponse = z.object({ voices: z.array(VoiceInfo) });
export type VoiceListResponse = z.infer<typeof VoiceListResponse>;

/** Engines that transcribe on the server: the cloud engines and Selfvoice. */
export const SttEngine = z.enum(["elevenlabs", "openai", "local"]);
export type SttEngine = z.infer<typeof SttEngine>;

/**
 * `POST /api/stt?engine=&language=`: the body is the recorded audio (raw bytes with an
 * `audio/*` content type, or multipart with a `file` field), up to 25 MB. `engine` defaults
 * to `settings.voice.dictation.engine` (when that is `browser`, ElevenLabs). The `local`
 * engine only takes WAV, 16-bit PCM, mono at `LOCAL_STT_SAMPLE_RATE`, at most
 * `LOCAL_STT_MAX_SECONDS` long (the UI converts the recording before uploading).
 */
export const SttQuery = z.object({
  engine: SttEngine.optional(),
  /** ISO 639-1 hint, e.g. `en`. */
  language: z.string().min(2).max(10).optional(),
  /**
   * The project dictated into, or a session of it, so Selfvoice can be given the project's words
   * (`voice.dictation.projectWords`). Ignored by the cloud engines.
   */
  projectId: z.string().min(1).max(100).optional(),
  sessionId: z.string().min(1).max(100).optional(),
});
export type SttQuery = z.infer<typeof SttQuery>;

export const SttResponse = z.object({
  text: z.string(),
  language: z.string().nullable(),
  engine: SttEngine,
  /** How long the server spent transcribing, in milliseconds (local engine). */
  elapsedMs: z.number().nonnegative().optional(),
});
export type SttResponse = z.infer<typeof SttResponse>;

// ---------------------------------------------------------------- Selfvoice (§11.3)

/**
 * Dictation engines (`settings.voice.dictation.engine`): the browser's speech recognition,
 * a cloud engine through the server, or `local`, which is Selfvoice: the English speech
 * recognition that ships inside CodeFactory and runs on the CodeFactory server. The stored
 * value stays `local` so settings files written before the rename keep loading.
 */
export const DictationEngine = z.enum(["browser", "elevenlabs", "openai", "local"]);
export type DictationEngine = z.infer<typeof DictationEngine>;

/** Audio format the local engine accepts: WAV, 16-bit PCM, mono, at this sample rate. */
export const LOCAL_STT_SAMPLE_RATE = 16_000;
/** Longest clip the local engine transcribes in one request, in seconds. */
export const LOCAL_STT_MAX_SECONDS = 120;

/**
 * `GET /api/voice/local`: Selfvoice on this machine. It is part of the installation, so there
 * is nothing to download: it is either ready, or `supported` is false and `unsupportedReason`
 * says why (no runtime for this platform, an old Linux, or files missing from the install).
 */
export const SelfvoiceStatus = z.object({
  /** True when Selfvoice can transcribe on this machine. */
  supported: z.boolean(),
  /** `process.platform-process.arch` of the server, e.g. `win32-x64`. */
  platform: z.string(),
  unsupportedReason: z.string().nullable(),
  /** Version of the speech runtime that ships with this build. */
  version: z.string(),
  /** The language it understands, e.g. `English`. */
  language: z.string(),
  /** Size of the bundled speech model on disk, in bytes. */
  modelBytes: z.int().nonnegative(),
  /** True while the model is loaded in memory; it stays until unloaded or another engine is chosen. */
  loaded: z.boolean(),
});
export type SelfvoiceStatus = z.infer<typeof SelfvoiceStatus>;
