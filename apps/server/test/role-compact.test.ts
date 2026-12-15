import { describe, expect, it } from "vitest";
import { compactBeforeWake, ROLE_COMPACT_TOKENS } from "../src/services/orchestration/role-compact";

describe("compactBeforeWake", () => {
  it("compacts a grown role session, not a small one or one with no reported context", () => {
    expect(compactBeforeWake({ contextTokens: ROLE_COMPACT_TOKENS })).toBe(true);
    expect(compactBeforeWake({ contextTokens: ROLE_COMPACT_TOKENS - 1 })).toBe(false);
    expect(compactBeforeWake({})).toBe(false);
    expect(compactBeforeWake(null)).toBe(false);
  });

  it("uses half the window when that is smaller", () => {
    expect(compactBeforeWake({ contextTokens: 50_000, contextWindow: 100_000 })).toBe(true);
    expect(compactBeforeWake({ contextTokens: 49_999, contextWindow: 100_000 })).toBe(false);
  });
});
