import { describe, expect, it, vi } from "vitest";
import { memoryLine, startMemoryLog } from "../src/services/memory-log";

const MB = 1_048_576;

describe("the server's memory line", () => {
  it("names heap, rss, external, connections and capabilities", () => {
    const line = memoryLine(
      {
        heapUsed: 300 * MB,
        heapTotal: 512 * MB,
        rss: 900 * MB,
        external: 40 * MB,
        arrayBuffers: 0,
      },
      { clients: 2, buffered: 3 * MB, comparing: 6 },
    );
    expect(line).toBe(
      "memory: heap 300 MB of 512 MB, rss 900 MB, external 40 MB, 2 UI connections (3 MB waiting), 6 capabilities comparing",
    );
  });

  it("writes every interval until stopped", () => {
    vi.useFakeTimers();
    const lines: string[] = [];
    const stop = startMemoryLog(
      (l) => lines.push(l),
      () => ({ clients: 1, buffered: 0, comparing: 1 }),
      1000,
    );
    vi.advanceTimersByTime(2500);
    stop();
    vi.advanceTimersByTime(5000);
    vi.useRealTimers();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("1 UI connection (0 MB waiting), 1 capability comparing");
  });
});
