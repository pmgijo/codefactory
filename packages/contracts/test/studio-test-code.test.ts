import { describe, expect, it } from "vitest";
import { featureInFocus, isTestCode } from "../src/studio-home-check";

/** Test fixtures and mock data are no features of the product, so they count for no focus. */

describe("test code among old features", () => {
  it("tells test code by its name or by living only in test files", () => {
    expect(isTestCode({ name: "CBS offset group test fixtures" })).toBe(true);
    expect(isTestCode({ name: "Mapping test fixture" })).toBe(true);
    expect(
      isTestCode({ name: "Rate lock", code: [{ path: "src/__tests__/rate.ts", line: 1 }] }),
    ).toBe(true);
    expect(
      isTestCode({ name: "Rate lock", code: [{ path: "src/rate.spec.ts", line: null }] }),
    ).toBe(true);
    expect(
      isTestCode({
        name: "Rate lock",
        code: [
          { path: "src/rate.ts", line: 1 },
          { path: "test/rate.ts", line: 1 },
        ],
      }),
    ).toBe(false);
    expect(isTestCode({ name: "Testament upload" })).toBe(false);
  });

  it("keeps test code out of every focus", () => {
    const f = { name: "Mock lender data", scope: null, homeCheck: null };
    expect(featureInFocus(f, null)).toBe(false);
    expect(featureInFocus({ ...f, name: "Lender data" }, null)).toBe(true);
  });
});
