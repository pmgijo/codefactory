import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * What Selfvoice ships with (§11.3). Everything is part of the installation, so nothing is
 * downloaded and the feature works offline and behind a firewall.
 *
 * - **Runtime:** a speech-recognition engine built as a Node-API addon, one prebuilt binary per
 *   platform in `voice/runtime/<platform>-<arch>/selfvoice.node` (MIT, see `voice/NOTICE.txt`).
 *   Node-API keeps it loadable from any Node or Electron version.
 * - **Model:** one small English model, `voice/selfvoice-en.bin` (5-bit quantised, about 32 MB, MIT).
 *
 * The model is pinned by size so a truncated copy is reported instead of loaded.
 */

/** Version of the bundled runtime. */
export const SELFVOICE_RUNTIME_VERSION = "1.1.3";

/** Size in bytes of the bundled model file. */
export const SELFVOICE_MODEL_BYTES = 32_166_155;

/** The language the bundled model understands. */
export const SELFVOICE_LANGUAGE = "English";

/** Platforms with a bundled runtime, as `process.platform-process.arch`. */
export const SELFVOICE_PLATFORMS = [
  "win32-x64",
  "win32-arm64",
  "darwin-x64",
  "darwin-arm64",
  "linux-x64",
  "linux-arm64",
] as const;

/** `win32-x64` style key for the current process. */
export function currentPlatform(): string {
  return `${process.platform}-${process.arch}`;
}

/** The model's file name inside the `voice` folder. */
export const MODEL_FILE = "selfvoice-en.bin";

/** The runtime binary for `platform` inside `voiceDir`. */
export function runtimeFile(voiceDir: string, platform: string): string {
  return join(voiceDir, "runtime", platform, "selfvoice.node");
}

/**
 * A faster build that sits beside the standard one where there is one (Windows x64: a Vulkan
 * build of `@fugood/node-whisper` 1.2.0-rc.3, which uses the graphics chip and the CPU's AVX). It
 * needs Vulkan drivers, so the standard build stays as the fallback.
 */
export function fastRuntimeFile(voiceDir: string, platform: string): string {
  return join(voiceDir, "runtime", platform, "selfvoice-vulkan.node");
}

/**
 * The `voice` folder in the repository (`apps/server/voice/`) or next to a bundle
 * (`dist/voice/`); null when the installation has none.
 */
export function findVoiceDir(explicit?: string): string | null {
  // A folder named by the caller (tests) is the only one looked at.
  if (explicit) return existsSync(join(explicit, MODEL_FILE)) ? explicit : null;
  const here = import.meta.dirname;
  const candidates = [
    resolve(here, "../../../../voice"),
    resolve(here, "voice"),
    resolve(here, "../voice"),
  ];
  return candidates.find((c) => existsSync(join(c, MODEL_FILE))) ?? null;
}
