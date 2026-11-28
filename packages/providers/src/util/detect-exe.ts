import path from "node:path";
import type { BrokenExecutable } from "@codefactory/contracts";
import type { ResolvedCommand } from "./exec";
import { type ExecutableLookup, findExecutable, type LocateOptions, runsVersion } from "./locate";

export interface DetectExeOptions {
  /** Use this copy instead of looking (tests, explicit configuration). */
  executable?: ResolvedCommand;
  /** An already finished look-up (the adapter keeps its result for spawning). */
  lookup?: ExecutableLookup;
  /** Options for `findExecutable` (tests). */
  locate?: LocateOptions;
  timeoutMs?: number;
  /** The provider's oldest supported version: an older copy is used only as a last resort. */
  minVersion?: string;
}

/** Find `name` for detection: a given copy is checked like any other. Never throws. */
export async function lookupForDetect(
  name: string,
  opts: DetectExeOptions,
): Promise<ExecutableLookup> {
  if (opts.lookup) return opts.lookup;
  if (opts.executable) {
    const result = await runsVersion(opts.executable, opts.timeoutMs);
    return result.ok
      ? { command: opts.executable, version: result.version, broken: [] }
      : { version: null, broken: [{ path: opts.executable.path, reason: result.reason }] };
  }
  return findExecutable(name, {
    timeoutMs: opts.timeoutMs,
    ...(opts.minVersion ? { minVersion: opts.minVersion } : {}),
    ...opts.locate,
  });
}

/**
 * "Claude Code 2.0.8 (`/usr/local/bin/claude`) is older than the tested minimum 2.1.250."
 * Names the file, so a leftover old copy is easy to find and remove.
 */
export function outdatedVersionMessage(
  label: string,
  version: string | null,
  file: string,
  minVersion: string,
): string {
  return `${label} ${version ?? "(unknown version)"} (\`${file}\`) is older than the tested minimum ${minVersion}.`;
}

const SHIM = /\.(cmd|bat|ps1)$/i;

/**
 * "Claude Code is installed, but the copy on this computer doesn't run. Reinstall it."
 * Plain words only: the broken files and why each one fails are in the status's `broken`
 * list, which the setup page shows under Details.
 */
export function brokenInstallMessage(label: string, broken: readonly BrokenExecutable[]): string {
  const [first] = broken;
  if (!first) return `${label} doesn't run on this computer. Reinstall it.`;
  const leftover =
    SHIM.test(path.win32.basename(first.path)) || first.reason === "points at a missing file";
  return leftover
    ? `${label} looks half-removed: a leftover file is still on this computer. Reinstall it, or delete the leftover.`
    : `${label} is installed, but it doesn't run. Reinstall it.`;
}
