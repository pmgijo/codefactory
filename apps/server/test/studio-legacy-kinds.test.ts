import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudioLegacyModule } from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { readInventory, writeModule } from "../src/services/studio/legacy-files";
import {
  businessRules,
  isNoisePath,
  isNonProduct,
  isTestModule,
  tagRuleKinds,
  unmapNonProduct,
  untaggedRules,
} from "../src/services/studio/legacy-kinds";
import { legacyByCapability } from "../src/services/studio/parity-answer";
import type { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** Only the product's business rules are compared; non-product features come off their capability. */

const dir = mkdtempSync(join(tmpdir(), "cf-legacy-kinds-"));
afterAll(() => removeTree(dir));

const mod = (module: string, features: unknown[]) =>
  StudioLegacyModule.parse({ module, code: "M", scannedAt: "2027-01-01T00:00:00.000Z", features });

const rule = (id: string, statement: string, path = "src/Loans.java", kind?: string) => ({
  id,
  statement,
  code: { path, line: 1 },
  ...(kind ? { kind } : {}),
});

describe("legacy kinds", () => {
  it("tells test and config modules and test-like features from product ones", () => {
    expect(isTestModule("apps/loans-tests")).toBe(true);
    expect(isTestModule("test-utils")).toBe(true);
    expect(isTestModule("apps/loans")).toBe(false);
    expect(isNonProduct("apps/config", { name: "Loan limits" })).toBe(true);
    expect(isNonProduct("apps/loans", { name: "Mock lender data" })).toBe(true);
    expect(isNonProduct("apps/loans", { name: "Loan limits" })).toBe(false);
    expect(isNoisePath("src/mocks/Lender.java")).toBe(true);
    expect(isNoisePath("src/Lender.java")).toBe(false);
  });

  it("takes non-product features off their capability and tags plumbing rules by place and wording", async () => {
    writeModule(
      dir,
      mod("apps/loans", [
        {
          id: "LF-1",
          name: "Loan limits",
          capabilityId: "cap",
          rules: [
            rule("BR-1", "A loan above 500000 must be referred", "src/Loans.java", "policy"),
            rule("BR-2", "The lender stub answers yes", "src/stubs/Lender.java"),
            rule("BR-3", "The dirty flag defaults to false"),
          ],
        },
        { id: "LF-2", name: "Test fixtures for loans", capabilityId: "cap" },
        { id: "LF-3", name: "Stub lender", capabilityId: "cap", treatment: "carry" },
      ]),
    );
    expect(unmapNonProduct(dir)).toBe(1);
    const features = readInventory(dir)[0]?.features ?? [];
    expect(features.find((f) => f.id === "LF-2")?.capabilityId).toBeNull();
    // The person carried it over themselves: it stays where they put it.
    expect(features.find((f) => f.id === "LF-3")?.capabilityId).toBe("cap");
    expect(
      legacyByCapability(readInventory(dir))
        .get("cap")
        ?.map((f) => f.feature.id),
    ).toEqual(["LF-1"]);
    // Nothing is left for an agent, so none is asked.
    expect(await tagRuleKinds({} as StudioService, "p", dir)).toBe(2);
    const rules = readInventory(dir)[0]?.features[0]?.rules ?? [];
    expect(rules.map((r) => r.kind)).toEqual(["policy", "technical", "technical"]);
    expect(businessRules(rules).map((r) => r.id)).toEqual(["BR-1"]);
    expect(untaggedRules(readInventory(dir))).toBe(0);
  });
});
