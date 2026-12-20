import { describe, expect, it } from "vitest";
import { SANDBOX_POOL_MAX, SandboxPoolStatus, Settings } from "../src";

describe("keep sandboxes ready", () => {
  it("is off by default, with a small pool", () => {
    const s = Settings.parse({}).sandboxes;
    expect(s.warmPool).toBe(false);
    expect(s.warmPoolSize).toBe(2);
  });

  it("keeps the size between one and the most", () => {
    expect(() => Settings.parse({ sandboxes: { warmPoolSize: 0 } })).toThrow();
    expect(() => Settings.parse({ sandboxes: { warmPoolSize: SANDBOX_POOL_MAX + 1 } })).toThrow();
    expect(Settings.parse({ sandboxes: { warmPoolSize: 4 } }).sandboxes.warmPoolSize).toBe(4);
  });

  it("round-trips the status", () => {
    const status = { enabled: true, size: 2, ready: 1, starting: 1, shaped: true, lastError: null };
    expect(SandboxPoolStatus.parse(JSON.parse(JSON.stringify(status)))).toEqual(status);
  });
});
