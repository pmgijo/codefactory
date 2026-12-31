import { describe, expect, it } from "vitest";
import { auditAdvice } from "../src/services/studio/evals-audit";

/** The compare audit's wrong verdicts turn into advice by cause, most common first. */
describe("advice from the compare audit", () => {
  it("counts each cause and leads with the most common", () => {
    const lines = auditAdvice([
      { check: "audit", cause: "replaced-call" },
      { check: "audit", cause: "narrow-search" },
      { check: "audit", cause: "narrow-search" },
      { check: "audit", cause: null },
      { check: "tags", cause: "vague" },
    ]);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Compare: 2 wrong verdicts came from code the compare didn't see/);
    expect(lines.some((l) => l.includes("1 wrong verdict compared an old call"))).toBe(true);
    expect(auditAdvice([])).toEqual([]);
  });
});
