import { StudioLegacyModule } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import {
  businessRules,
  isNonProduct,
  isTestModule,
  ruleKind,
  tagRuleKinds,
  unmapNonProduct,
} from "../src/services/studio/legacy-kinds";
import { legacyByCapability } from "../src/services/studio/parity-answer";

/** Only the product's business rules are compared; test modules and test-like features are not product. Kinds are written onto the rules. */

const mod = (module: string, features: unknown[]) =>
  StudioLegacyModule.parse({ module, code: "M", scannedAt: "2027-01-01T00:00:00.000Z", features });

const rule = (id: string, statement: string, path = "src/Loans.java") => ({
  id,
  statement,
  code: { path, line: 1 },
});

describe("legacy kinds", () => {
  it("tells test modules and test-like features from product ones", () => {
    expect(isTestModule("apps/loans-tests")).toBe(true);
    expect(isTestModule("test-utils")).toBe(true);
    expect(isTestModule("apps/loans")).toBe(false);
    expect(isTestModule("apps/audit")).toBe(false);
    expect(isNonProduct("apps/loans", { name: "Mock lender data" })).toBe(true);
    expect(isNonProduct("apps/loans", { name: "Loan limits" })).toBe(false);
  });

  it("tells business rules apart and marks screen, plumbing and test rules as expected to change", () => {
    expect(ruleKind(rule("a", "A loan above 500000 must be referred"))).toBe("policy");
    expect(ruleKind(rule("f", "The fee is 2% of the amount, rounded down"))).toBe("calculation");
    expect(ruleKind(rule("g", "The postcode is required and must be 4 digits"))).toBe("validation");
    expect(ruleKind(rule("b", "The header is shown in bold blue font"))).toBe("ux");
    expect(ruleKind(rule("c", "Each call is logged through the shared logger"))).toBe("technical");
    expect(ruleKind(rule("d", "Fails the build", "src/test/LoansTest.java"))).toBe("technical");
    // Nothing plainly says otherwise, so it stays a business rule.
    expect(ruleKind(rule("e", "Joint applicants share one address"))).toBe("policy");
  });

  it("takes non-product features off their capability and out of the compare", () => {
    const inventory = [
      mod("apps/loans", [
        {
          id: "LF-1",
          name: "Loan limits",
          capabilityId: "cap",
          rules: [
            rule("BR-1", "A loan above 500000 must be referred"),
            rule("BR-2", "Shown in bold font"),
          ],
        },
        { id: "LF-2", name: "Test fixtures for loans", capabilityId: "cap" },
        { id: "LF-3", name: "Stub lender", capabilityId: "cap", treatment: "carry" },
      ]),
    ];
    const changed = unmapNonProduct(inventory);
    expect(changed).toHaveLength(1);
    const features = changed[0]?.features ?? [];
    expect(features.find((f) => f.id === "LF-2")?.capabilityId).toBeNull();
    // The person carried it over themselves: it stays where they put it.
    expect(features.find((f) => f.id === "LF-3")?.capabilityId).toBe("cap");
    expect(
      legacyByCapability(inventory)
        .get("cap")
        ?.map((f) => f.feature.id),
    ).toEqual(["LF-1"]);
    // Kinds are written onto the rules (the caller saves them), and a kind already set stays.
    const tagged = tagRuleKinds(inventory);
    const rules = tagged[0]?.features[0]?.rules ?? [];
    expect(rules.map((r) => r.kind)).toEqual(["policy", "ux"]);
    expect(businessRules(rules).map((r) => r.id)).toEqual(["BR-1"]);
    expect(tagRuleKinds(tagged)).toEqual([]);
  });
});
