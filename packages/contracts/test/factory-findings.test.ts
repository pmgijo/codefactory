import { describe, expect, it } from "vitest";
import { FactoryFindingResult, FactoryScanFindingsReport } from "../src";

describe("factory finding results", () => {
  it("round-trips a result, with a pending outcome and no reason by default", () => {
    const parsed = FactoryFindingResult.parse({ source: "snyk", id: "SNYK-1", seen: "high||" });
    expect(parsed).toEqual({
      source: "snyk",
      id: "SNYK-1",
      seen: "high||",
      outcome: "pending",
      reason: null,
    });
    expect(FactoryFindingResult.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  it("takes a builder's report of fixed and left findings, and nothing empty", () => {
    const report = {
      findings: [
        { id: "a", outcome: "fixed" },
        { id: "b", outcome: "left", reason: "False positive" },
      ],
    };
    expect(FactoryScanFindingsReport.parse(report)).toEqual(report);
    expect(FactoryScanFindingsReport.safeParse({ findings: [] }).success).toBe(false);
    expect(
      FactoryScanFindingsReport.safeParse({ findings: [{ id: "a", outcome: "pending" }] }).success,
    ).toBe(false);
  });
});
