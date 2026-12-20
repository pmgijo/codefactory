import { describe, expect, it } from "vitest";
import { SANDBOX_POOL_SIZE, SandboxPoolStatus, Settings } from "../src";

describe("keep sandboxes ready", () => {
  it("is off by default, with a small fixed pool", () => {
    const s = Settings.parse({}).sandboxes;
    expect(s.warmPool).toBe(false);
    expect(SANDBOX_POOL_SIZE).toBe(2);
  });

  it("still reads settings saved with a pool size from before", () => {
    const s = Settings.parse({ sandboxes: { warmPool: true, warmPoolSize: 4 } }).sandboxes;
    expect(s).toMatchObject({ warmPool: true });
    expect("warmPoolSize" in s).toBe(false);
  });

  it("round-trips the status", () => {
    const status = { enabled: true, size: 2, ready: 1, starting: 1, shaped: true, lastError: null };
    expect(SandboxPoolStatus.parse(JSON.parse(JSON.stringify(status)))).toEqual(status);
  });
});
