/** How often the server writes its memory line. */
export const MEMORY_LOG_EVERY_MS = 5 * 60_000;

const mb = (bytes: number) => `${Math.round(bytes / 1_048_576)} MB`;

/** One line on the server's memory and what holds it, so a trend shows in the terminal. */
export function memoryLine(
  usage: NodeJS.MemoryUsage,
  extra: { clients: number; buffered: number; comparing: number },
): string {
  return [
    `memory: heap ${mb(usage.heapUsed)} of ${mb(usage.heapTotal)}`,
    `rss ${mb(usage.rss)}`,
    `external ${mb(usage.external)}`,
    `${extra.clients} UI connection${extra.clients === 1 ? "" : "s"} (${mb(extra.buffered)} waiting)`,
    `${extra.comparing} capabilit${extra.comparing === 1 ? "y" : "ies"} comparing`,
  ].join(", ");
}

/** Write the memory line every few minutes until stopped; it never keeps the process alive. */
export function startMemoryLog(
  log: (line: string) => void,
  extra: () => { clients: number; buffered: number; comparing: number },
  every = MEMORY_LOG_EVERY_MS,
): () => void {
  const write = () => {
    try {
      log(memoryLine(process.memoryUsage(), extra()));
    } catch {
      // A log line is never worth a failure.
    }
  };
  const timer = setInterval(write, every);
  timer.unref();
  return () => clearInterval(timer);
}
