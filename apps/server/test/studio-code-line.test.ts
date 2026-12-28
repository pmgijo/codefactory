import { describe, expect, it } from "vitest";
import { codeLine } from "../src/services/studio/material";

describe("code shown to an agent", () => {
  it("keeps a long line whole, and says so when one is cut", () => {
    // A tag closed past the old limit was read as never closed, and became a gap.
    const tag = `<input className="${"a".repeat(400)}" />`;
    expect(codeLine(tag)).toBe(tag);
    expect(codeLine("x".repeat(1_200))).toMatch(/line cut here: 200 more characters/);
  });
});
