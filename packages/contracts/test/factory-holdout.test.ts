import { describe, expect, it } from "vitest";
import {
  FactoryTuning,
  HOLDOUT_FILE_MAX_CHARS,
  HoldoutPath,
  holdoutApplies,
  holdoutProblem,
  ReviewHoldout,
  ReviewVerdict,
} from "../src";

// Holdout checks: the reviewer's own acceptance tests, kept from the author.
describe("holdout checks", () => {
  it("are off by default, and leave planned features' part reviews alone", () => {
    expect(FactoryTuning.parse({}).holdoutChecks).toBe(false);
    expect(holdoutApplies({})).toBe(true);
    expect(holdoutApplies({ plan: { parts: [] } })).toBe(false);
  });

  it("take only paths inside the holdout folder", () => {
    for (const ok of ["a.test.ts", "nested/b.spec.js"]) expect(HoldoutPath.parse(ok)).toBe(ok);
    for (const bad of [
      "/etc/passwd",
      "../x.ts",
      "a/../b.ts",
      "C:/x.ts",
      "a\\b.ts",
      "a//b.ts",
      "",
    ]) {
      expect(HoldoutPath.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("cap the size of what is kept", () => {
    const file = (n: number) => ({ path: `t${n}.ts`, content: "x".repeat(HOLDOUT_FILE_MAX_CHARS) });
    expect(
      ReviewHoldout.safeParse({ results: [], files: [file(1), file(2), file(3)] }).success,
    ).toBe(true);
    expect(ReviewHoldout.safeParse({ results: [], files: [1, 2, 3, 4].map(file) }).success).toBe(
      false,
    );
  });

  it("round-trip on a verdict, which parses without them as before", () => {
    const base = {
      verdict: "request_changes",
      summary: "No header row",
      vision: { aligned: true },
      tests: { adequate: true },
      security: { concerns: [] },
    };
    expect(ReviewVerdict.parse(base).holdout).toBeUndefined();
    const holdout = { results: [{ criterion: 1, passed: false, note: "No header" }], files: [] };
    const parsed = ReviewVerdict.parse({ ...base, holdout });
    expect(ReviewVerdict.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  it("say what a verdict lacks, and let rejects and environment blocks through", () => {
    const v = (verdict: string, extra: object = {}) => ({ verdict, ...extra });
    const files = [{ path: "a.test.ts", content: "test" }];
    expect(holdoutProblem(v("approve"), 2)).toMatch(/send `holdout`/);
    expect(holdoutProblem(v("reject"), 2)).toBeNull();
    expect(holdoutProblem(v("request_changes", { blockers: "environment" }), 2)).toBeNull();
    expect(
      holdoutProblem(
        v("approve", { holdout: { results: [{ criterion: 1, passed: true }], files } }),
        2,
      ),
    ).toMatch(/no result for criterion 2/);
    expect(
      holdoutProblem(
        v("approve", { holdout: { results: [{ criterion: 1, passed: true }], files: [] } }),
        1,
      ),
    ).toMatch(/`holdout.files` is empty/);
    expect(
      holdoutProblem(
        v("approve", { holdout: { results: [{ criterion: 1, passed: true }], files } }),
        1,
      ),
    ).toBeNull();
  });
});
