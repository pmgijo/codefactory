import type { SttEngine, SttResponse } from "@codefactory/contracts";
import type { CodeFactoryClient } from "@/lib/api";
import type { SpeechToText } from "./engines";
import { canCapture, startMicCapture } from "./mic-capture";
import { createSegmentedStt } from "./segmented-stt";
import { SEGMENTER_DEFAULTS } from "./segmenter";
import { toSelfvoiceWav } from "./wav";

/** `en-US` -> `en` (server engines take ISO 639-1 hints). */
export function languageHint(language: string | null | undefined): string | undefined {
  const code = language?.split("-")[0]?.toLowerCase();
  return code && code.length >= 2 ? code : undefined;
}

/**
 * Send a recording to `/api/stt` (the Settings test). Selfvoice takes 16 kHz mono WAV, so
 * the clip is decoded and converted in the browser first; the cloud engines take it as recorded.
 */
export async function transcribeRecording(
  client: CodeFactoryClient,
  audio: Blob,
  engine: SttEngine,
  language?: string | null,
): Promise<SttResponse> {
  const body = engine === "local" ? await toSelfvoiceWav(audio) : audio;
  return client.voice.stt(body, { engine, language: languageHint(language) });
}

/**
 * Selfvoice pays for a full 30-second window on every clip, however short, so a pause doesn't end
 * its segment: the recording goes as one clip on stop (still cut at the longest segment).
 */
export const SELFVOICE_SEGMENTER = { pauseMs: SEGMENTER_DEFAULTS.maxSegmentMs };

/** The project dictated into, or a session of it: Selfvoice gets that project's words. */
export interface DictationScope {
  projectId?: string;
  sessionId?: string;
}

/**
 * Server-side dictation (§11.3) with ElevenLabs Scribe, OpenAI or Selfvoice: the microphone
 * is split into segments on short pauses and each one goes to `/api/stt` as soon as it ends, so
 * text appears while the user speaks. Selfvoice sends one clip on stop instead.
 */
export function createCloudStt(
  client: CodeFactoryClient,
  engine: SttEngine,
  scope: DictationScope = {},
): SpeechToText {
  return createSegmentedStt({
    supported: canCapture(),
    capture: startMicCapture,
    segmenter: engine === "local" ? SELFVOICE_SEGMENTER : undefined,
    transcribe: async (wav, language) =>
      (await client.voice.stt(wav, { engine, language: languageHint(language), ...scope })).text,
  });
}
