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

  it("tells test, config and mock code from the product", () => {
    expect(isTestModule("apps/loans-tests")).toBe(true);
    expect(isTestModule("apps/audit")).toBe(false);
    expect(isNonProduct("app-config", { name: "Feature flags" })).toBe(true);
    expect(isNonProduct("apps/loans", { name: "Mock lender data" })).toBe(true);
    // A name that says "test" with real code behind it is product.
    expect(
      isNonProduct("apps/loans", {
        name: "Serviceability test",
        code: [{ path: "src/Svc.java", line: 1 }],
      }),
    ).toBe(false);
    expect(
      isNonProduct("apps/loans", {
        name: "Lender stub",
        code: [{ path: "src/mocks/Lender.java", line: 1 }],
      }),
    ).toBe(true);
    expect(
      isNonProduct("apps/loans", {
        name: "Loan limits",
        code: [{ path: "src/Limits.java", line: 3 }],
      }),
    ).toBe(false);
  });
});

describe("developer tools modules", () => {
  it("are no product", () => {
    expect(isNonProduct("scripts", { name: "Reset demo data" })).toBe(true);
    expect(isNonProduct("apps/dev-tools", { name: "Print the queue" })).toBe(true);
    expect(isNonProduct("apps/loans", { name: "Loan limits" })).toBe(false);
  });
});
