import { describe, expect, it } from "vitest";
import {
  capabilityTrace,
  StudioCapability,
  StudioLegacyModule,
  StudioParity,
  traceFileName,
  traceMarkdown,
} from "../src";

/** A capability's trace is built from what was read and compared, and marks what is a guess. */

const at = "2026-12-29T10:00:00.000Z";
const capability = StudioCapability.parse({
  id: "cap.topup",
  name: "Top-up serviceability",
  state: "partial",
});
const inventory = [
  StudioLegacyModule.parse({
    module: "loans",
    code: "LOANS",
    scannedAt: at,
    features: [
      {
        id: "LF-1",
        name: "Top-up check",
        capabilityId: "cap.topup",
        code: [{ path: "loans/TopUp.java", line: 10 }],
        rules: [
          {
            id: "BR-LOANS-001",
            statement: "Block top-ups in arrears",
            code: { path: "loans/TopUp.java", line: 20 },
          },
          { id: "BR-LOANS-002", statement: "Cap the top-up at 80% LVR" },
        ],
        contractIds: ["C-1"],
      },
    ],
    contracts: [
      {
        id: "C-1",
        name: "Assess",
        system: "Credit decisioning",
        fields: [{ name: "purpose", type: "enum" }],
      },
    ],
  }),
];
const parity = StudioParity.parse({
  capabilityId: "cap.topup",
  status: "done",
  startedAt: at,
  finishedAt: at,
  items: [
    {
      id: "p1",
      subject: "Arrears block",
      result: "different",
      ruleId: "BR-LOANS-001",
      confidence: "high",
      legacy: { path: "loans/TopUp.java", line: 20 },
      current: { path: "apps/topup/check.ts", line: 4 },
      currentSays: "Warns but allows it",
    },
  ],
});

describe("a capability's trace", () => {
  it("links each rule to both sides and marks what was never compared", () => {
    const t = capabilityTrace({
      capability,
      area: "Assessment",
      inventory,
      parity,
      evidence: [],
      profiles: [],
      asIs: [],
    });
    expect(t.parity).toBe("different");
    expect(t.rules.map((r) => [r.id, r.status, r.mark])).toEqual([
      ["BR-LOANS-001", "different", "confirmed"],
      ["BR-LOANS-002", "not-compared", "unchecked"],
    ]);
    expect(t.rules[0]?.newAt).toBe("apps/topup/check.ts:4");
    expect(t.features[0]?.newAt).toBe("apps/topup/check.ts:4");
    expect(t.contracts[0]?.fields[0]?.result).toBe("not-compared");
    expect(t.links).toEqual({ confirmed: 2, guess: 0, total: 4 });
    const md = traceMarkdown(t);
    expect(md).toContain("# Top-up serviceability");
    expect(md).toContain(
      "| Different | BR-LOANS-001 Block top-ups in arrears | loans/TopUp.java:20 | apps/topup/check.ts:4 | confirmed |",
    );
    expect(traceFileName("Top-up serviceability")).toBe("top-up-serviceability.md");
  });

  it("is unmatched when no old feature belongs to it", () => {
    const t = capabilityTrace({
      capability: StudioCapability.parse({ id: "cap.other", name: "Other" }),
      area: "Assessment",
      inventory,
      parity: undefined,
      evidence: [],
      profiles: [],
      asIs: [],
    });
    expect(t.parity).toBe("unmatched");
    expect(t.features).toEqual([]);
  });
});
