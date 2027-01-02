import { copyFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

/**
 * Atomic file writes that hold up on Windows. A save writes a temp file and renames it over the
 * real one, so a reader never sees half a file. On Windows that rename fails with EPERM, EACCES
 * or EBUSY while anything else has the target open for a moment: antivirus scanning the file just
 * written, the search indexer, a backup tool. So the rename is tried again for about two seconds,
 * then the temp file is copied over the target instead, and the temp file is always removed.
 */

const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const TRIES = 10;
const waiter = new Int32Array(new SharedArrayBuffer(4));

/** Wait without giving up the thread: the callers are synchronous. */
function pause(ms: number): void {
  Atomics.wait(waiter, 0, 0, ms);
}

/** True for the errors a held file gives on Windows. */
export const isBusyError = (error: unknown): boolean =>
  BUSY.has((error as NodeJS.ErrnoException)?.code ?? "");

/** Move `tmp` over `file`, waiting out a file another program holds for a moment. */
export function replaceFileSync(
  tmp: string,
  file: string,
  opts: { tries?: number; wait?: (ms: number) => void; rename?: typeof renameSync } = {},
): void {
  const rename = opts.rename ?? renameSync;
  const wait = opts.wait ?? pause;
  const tries = opts.tries ?? TRIES;
  for (let i = 0; ; i++) {
    try {
      rename(tmp, file);
      return;
    } catch (error) {
      if (!isBusyError(error)) {
        rmSync(tmp, { force: true });
        throw error;
      }
      if (i + 1 < tries) {
        wait(Math.min(20 * 2 ** i, 400));
        continue;
      }
      // Still held: write the content in place, which a file open for reading allows.
      try {
        copyFileSync(tmp, file);
        return;
      } catch {
        throw error;
      } finally {
        rmSync(tmp, { force: true });
      }
    }
  }
}

let counter = 0;

/** Write `data` to `file` atomically: a temp file beside it, then `replaceFileSync`. */
export function writeFileAtomicSync(
  file: string,
  data: string | Uint8Array,
  options?: Parameters<typeof writeFileSync>[2],
): void {
  const tmp = `${file}.${process.pid}.${++counter}.tmp`;
  writeFileSync(tmp, data, options);
  replaceFileSync(tmp, file);
}
