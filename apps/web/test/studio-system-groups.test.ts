import { describe, expect, it } from "vitest";
import { kindOf } from "../src/components/studio/system-groups";

describe("kindOf", () => {
  it("sorts the systems the old app calls by kind from their names and calls", () => {
    expect(kindOf("SSO Login", [])).toBe("Authentication");
    expect(kindOf("Valuation", ["POST https://valex/api/order"])).toBe("Web services");
    expect(kindOf("Loans DB", ["SELECT * FROM loans"])).toBe("Database");
    expect(kindOf("Docs", ["upload to SharePoint"])).toBe("Files and documents");
    expect(kindOf("Something", ["foo"])).toBe("Other");
  });
});
