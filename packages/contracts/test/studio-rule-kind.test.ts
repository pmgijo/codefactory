import { describe, expect, it } from "vitest";
import {
  expectedToChange,
  isNonProduct,
  isTestModule,
  StudioLegacyRule,
  StudioRuleKind,
} from "../src";

describe("rule kinds and what is no product", () => {
  it("round-trips a rule's kind, reads older rules without one, and drops an unknown one", () => {
    const rule = StudioLegacyRule.parse({
      id: "BR-1",
      statement: "Cap at 80%",
      kind: "calculation",
    });
    expect(StudioLegacyRule.parse(JSON.parse(JSON.stringify(rule)))).toEqual(rule);
    expect(StudioLegacyRule.parse({ id: "BR-1", statement: "Cap" }).kind).toBeUndefined();
    expect(StudioLegacyRule.parse({ id: "BR-1", statement: "Cap", kind: "vibes" }).kind).toBeNull();
    expect(StudioRuleKind.options.filter(expectedToChange)).toEqual(["ux", "technical"]);
    expect(expectedToChange(null)).toBe(false);
  });

  it("tells test, build and script code from the product", () => {
    expect(isTestModule("apps/loans-tests")).toBe(true);
    expect(isTestModule("apps/audit")).toBe(false);
    expect(isNonProduct("scripts", { name: "Reset the database" })).toBe(true);
    expect(isNonProduct("apps/loans", { name: "Mock lender data" })).toBe(true);
    expect(
      isNonProduct("apps/loans", { name: "Data fix", code: [{ path: "tools/fix.sh", line: 1 }] }),
    ).toBe(true);
    expect(
      isNonProduct("apps/loans", {
        name: "Loan limits",
        code: [{ path: "src/Limits.java", line: 3 }],
      }),
    ).toBe(false);
  });
});
