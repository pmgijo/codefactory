import { describe, expect, it } from "vitest";
import { missingAdvice } from "../src/services/studio/evals-missing";

/** The compare check's wrong results turn into plain advice, with no agent asked. */
describe("advice from the compare check", () => {
  it("names missing points found elsewhere and replaced calls with no stand-in", () => {
    const lines = missingAdvice([
      { check: "missing", claim: "The new app doesn't do it" },
      { check: "missing", claim: "The new app doesn't do it" },
      {
        check: "missing",
        claim: "Replaced by another design: the new app does this job its own way",
      },
      { check: "tags", claim: "Tagged X" },
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Compare: 2 points it called missing were found/);
    expect(lines[1]).toMatch(/1 old call counted as replaced/);
    expect(missingAdvice([])).toEqual([]);
  });
});
