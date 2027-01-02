import { describe, expect, it } from "vitest";
import {
  capabilityLegacy,
  capabilityTrace,
  featureCoverageText,
  legacyLines,
  MarkStudioNewRequest,
  notApplicableRules,
  StudioCapability,
  StudioLegacyModule,
  StudioParity,
  traceFileName,
  traceMarkdown,
  traceReferenceLines,
  UpdateLegacyFeatureRequest,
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
  it("tells a rule its compared part found no gap for from one it said nothing of", () => {
    const inParts = (same: string[]) =>
      capabilityTrace({
        capability,
        area: "Assessment",
        inventory,
        parity: { ...parity, items: [], covered: ["BR-LOANS-001", "BR-LOANS-002"], same },
        evidence: [],
        profiles: [],
        asIs: [],
      });
    const saved = { ...parity, covered: ["BR-LOANS-002"], same: ["BR-LOANS-002"] };
    expect(StudioParity.parse(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(StudioParity.parse({ ...parity, covered: undefined })).toMatchObject({
      covered: [],
      same: [],
    });
    const quiet = inParts(["BR-LOANS-001"]);
    expect(quiet.rules.map((r) => r.status)).toEqual(["no-gap", "unaccounted"]);
    // A rule nobody accounted for keeps the capability from reading as a match.
    expect(quiet.parity).toBe("unsure");
    const all = inParts(["BR-LOANS-001", "BR-LOANS-002"]);
    expect(all.rules.map((r) => r.status)).toEqual(["no-gap", "no-gap"]);
    expect(all.parity).toBe("matches");
  });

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

  it("leaves out a feature marked not applicable, and its points", () => {
    const off = inventory.map((m) => ({
      ...m,
      features: m.features.map((f) => ({
        ...f,
        treatment: "retire" as const,
        retireReason: "Dropped",
      })),
    }));
    const t = capabilityTrace({
      capability,
      area: "Assessment",
      inventory: off,
      parity,
      evidence: [],
      profiles: [],
      asIs: [],
    });
    expect(t.parity).toBe("unmatched");
    expect(t.rules).toEqual([]);
    expect(t.notApplicable).toBe(1);
    expect(traceMarkdown(t)).toContain("not applicable: Dropped");
  });

  it("is new in this app when the person says the old app has nothing like it", () => {
    const t = capabilityTrace({
      capability: StudioCapability.parse({ id: "cap.other", name: "Other", newInApp: true }),
      area: "Assessment",
      inventory,
      parity: undefined,
      evidence: [],
      profiles: [],
      asIs: [],
    });
    expect(t.parity).toBe("new");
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

  it("round-trips the two parity decisions", () => {
    const mark = { capabilityIds: ["cap.other"], newInApp: true };
    expect(MarkStudioNewRequest.parse(JSON.parse(JSON.stringify(mark)))).toEqual(mark);
    const na = { treatment: "retire" as const, reason: "Branch-only process" };
    expect(UpdateLegacyFeatureRequest.parse(JSON.parse(JSON.stringify(na)))).toEqual(na);
  });

  it("feeds a story's brief: open rules with their compare, matches folded, low guesses left out", () => {
    const inv = inventory.map((m) => ({
      ...m,
      features: m.features.map((f) => ({
        ...f,
        rules: [
          ...f.rules,
          {
            id: "BR-LOANS-003",
            statement: "Show the surplus",
            code: null,
            status: "keep" as const,
            newStatement: null,
            reason: null,
          },
          {
            id: "BR-LOANS-004",
            statement: "Round down",
            code: null,
            status: "keep" as const,
            newStatement: null,
            reason: null,
          },
        ],
      })),
    }));
    const more = StudioParity.parse({
      ...parity,
      items: [
        ...parity.items,
        {
          id: "p3",
          subject: "Surplus",
          result: "matches",
          ruleId: "BR-LOANS-003",
          confidence: "high",
        },
        {
          id: "p4",
          subject: "Rounding",
          result: "different",
          ruleId: "BR-LOANS-004",
          confidence: "low",
        },
      ],
    });
    const trace = capabilityTrace({
      capability,
      area: "Assessment",
      inventory: inv,
      parity: more,
      evidence: [],
      profiles: [],
      asIs: [],
    });
    const legacy = capabilityLegacy("cap.topup", inv);
    const ref = { trace, targets: [] };
    const lines = legacyLines(legacy, ref).join("\n");
    expect(lines).toContain(
      "Verify: [BR-LOANS-001] Block top-ups in arrears (legacy: loans/TopUp.java:20); compare: the new app does it differently (apps/topup/check.ts:4)",
    );
    expect(lines).toContain("Verify: [BR-LOANS-004] Round down");
    expect(lines).not.toContain("Round down; compare");
    expect(lines).not.toContain("BR-LOANS-003");
    expect(lines).toContain("1 more rule already matches the old app: keep it true.");
    expect(lines).toMatch(/fits this story and how this app is used/);
    const reference = traceReferenceLines(legacy, ref).join("\n");
    expect(reference).toContain("## Reference: what this touches");
    expect(reference).toContain("not extra scope");
    expect(reference).toContain(".codefactory/studio/trace/top-up-serviceability.md");
  });

  it("keeps a capability's steps while it is compared, and reads older saves without them", () => {
    expect(parity.steps).toBeNull();
    const moving = StudioParity.parse({
      ...parity,
      status: "checking",
      steps: { done: 2, total: 5 },
    });
    expect(StudioParity.parse(JSON.parse(JSON.stringify(moving))).steps).toEqual({
      done: 2,
      total: 5,
    });
  });

  it("maps each feature to its rules with their coverage, and leaves out what is no product", () => {
    const inv = [
      StudioLegacyModule.parse({
        ...inventory[0],
        features: [
          {
            ...inventory[0]?.features[0],
            rules: [
              ...(inventory[0]?.features[0]?.rules ?? []),
              { id: "BR-LOANS-003", statement: "The button is blue", kind: "ux" },
              { id: "BR-LOANS-004", statement: "Round down", kind: "calculation" },
            ],
          },
          {
            id: "LF-2",
            name: "Test fixtures for loans",
            capabilityId: "cap.topup",
            rules: [{ id: "BR-LOANS-009", statement: "Seed five loans" }],
          },
        ],
      }),
    ];
    const t = capabilityTrace({
      capability,
      area: "Assessment",
      inventory: inv,
      parity: StudioParity.parse({
        ...parity,
        items: [
          ...parity.items,
          {
            ...parity.items[0],
            id: "p2",
            subject: "Round down",
            result: "matches",
            ruleId: "BR-LOANS-004",
            current: { path: "apps/topup/round.ts", line: 2 },
          },
          { ...parity.items[0], id: "p9", result: "missing", ruleId: "BR-LOANS-009" },
        ],
      }),
      evidence: [],
      profiles: [],
      asIs: [],
    });
    // The test-like feature is neither traced nor a gap.
    expect(t.features.map((f) => f.id)).toEqual(["LF-1"]);
    expect(notApplicableRules(inv).has("BR-LOANS-009")).toBe(true);
    expect(t.rules.map((r) => [r.id, r.status])).toEqual([
      ["BR-LOANS-001", "different"],
      ["BR-LOANS-002", "not-compared"],
      ["BR-LOANS-003", "expected-change"],
      ["BR-LOANS-004", "matches"],
    ]);
    const f = t.features[0];
    // The rule expected to change isn't counted.
    expect(f?.coverage).toEqual({ total: 3, done: 1, different: 1, missing: 0, unsettled: 1 });
    expect(
      featureCoverageText(
        f?.coverage ?? { total: 0, done: 0, different: 0, missing: 0, unsettled: 0 },
      ),
    ).toBe("1 of 3 rules done · 1 different · 1 not settled");
    // Its file comes from a real compare point, never the capability's first file.
    expect(f?.newAt).toBe("apps/topup/check.ts:4");
    expect(t.rules.find((r) => r.id === "BR-LOANS-003")?.next).toMatch(/Expected to change/);
    expect(featureCoverageText({ total: 0, done: 0, different: 0, missing: 0, unsettled: 0 })).toBe(
      "No rules recorded",
    );
    expect(traceMarkdown(t)).toContain(
      "apps/topup/check.ts:4 (1 of 3 rules done · 1 different · 1 not settled)",
    );
  });

  it("doesn't count rules the compare never reads as links to check", () => {
    const withTech = inventory.map((m) =>
      StudioLegacyModule.parse({
        ...m,
        features: m.features.map((f) => ({
          ...f,
          rules: [
            ...f.rules,
            { id: "BR-LOANS-T1", statement: "The mock returns 200", kind: "technical" },
          ],
        })),
      }),
    );
    const t = capabilityTrace({
      capability,
      area: "Assessment",
      inventory: withTech,
      parity,
      evidence: [],
      profiles: [],
      asIs: [],
    });
    expect(t.rules.some((r) => r.id === "BR-LOANS-T1")).toBe(true);
    expect(t.links).toEqual({ confirmed: 2, guess: 0, total: 4 });
  });
});
