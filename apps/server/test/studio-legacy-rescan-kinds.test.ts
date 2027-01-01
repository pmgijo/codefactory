import { StudioLegacyModule } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { LegacyAnswer, mergeLegacy } from "../src/services/studio/legacy-scan";

/** Reading a changed module again keeps the kinds its rules were given. */

const at = "2027-01-02T06:51:00.000Z";
const old = StudioLegacyModule.parse({
  module: "loans",
  code: "LOANS",
  scannedAt: at,
  features: [
    {
      id: "LF-LOANS-01",
      name: "Loan limits",
      rules: [
        { id: "BR-LOANS-001", statement: "A loan above 500000 is referred", kind: "policy" },
        { id: "BR-LOANS-002", statement: "The limit shows in bold", kind: "ux" },
      ],
    },
  ],
});

describe("a module read again", () => {
  it("keeps each rule's kind, also when its feature is named again differently", () => {
    const answer = LegacyAnswer.parse({
      features: [
        {
          name: "Loan limits",
          summary: "Limits",
          rules: [{ statement: "A loan above 500000 is referred", kind: "validation" }],
        },
        {
          name: "Limit display",
          summary: "How the limit shows",
          rules: [{ statement: "The limit  shows in bold" }, { statement: "A new rule" }],
        },
      ],
    });
    const merged = mergeLegacy(old, answer, {
      module: "loans",
      code: "LOANS",
      at,
      capabilityIds: new Set(),
    });
    const kinds = merged.features.flatMap((f) => f.rules.map((r) => [r.statement, r.kind ?? null]));
    expect(kinds).toEqual([
      // Same feature, same wording: its id and kind stay, whatever the new read says.
      ["A loan above 500000 is referred", "policy"],
      // Moved to a feature named differently: its kind stays.
      ["The limit  shows in bold", "ux"],
      ["A new rule", null],
    ]);
    expect(merged.features[0]?.rules[0]?.id).toBe("BR-LOANS-001");
  });
});
