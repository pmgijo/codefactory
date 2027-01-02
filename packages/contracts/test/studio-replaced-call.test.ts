import { describe, expect, it } from "vitest";
import {
  replacedCall,
  replacedContracts,
  StudioParity,
  type StudioParityItem,
  traceParity,
} from "../src";

/** An old call the new app doesn't make is replaced by another design, not a gap. */
const item = (over: Partial<StudioParityItem>) =>
  ({
    id: "i",
    subject: "s",
    kind: "rule",
    result: "matches",
    contractId: "",
    system: "",
    ...over,
  }) as StudioParityItem;

describe("old calls the new app does another way", () => {
  const call = item({ kind: "contract", contractId: "k1", system: "SIS", result: "missing" });

  it("counts a call made another way or not at all as replaced, fields too, unless its system stays the same", () => {
    const field = item({ kind: "field", contractId: "k1", system: "SIS", result: "missing" });
    const set = replacedContracts([call, field]);
    expect(replacedCall(call, set)).toBe(true);
    expect(replacedCall(field, set)).toBe(true);
    expect(replacedContracts([call], ["SIS"]).size).toBe(0);
    expect(replacedContracts([{ ...call, result: "different" }]).has("k1")).toBe(true);
    expect(replacedContracts([{ ...call, result: "matches" }]).size).toBe(0);
    expect(replacedCall(item({ result: "missing" }), set)).toBe(false);
  });

  it("calls a capability unsure when its only open points have no real file", () => {
    const parity = StudioParity.parse({
      capabilityId: "c",
      status: "done",
      startedAt: "2026-12-31T00:00:00.000Z",
      items: [item({ id: "r", result: "missing", unsure: "No file shows it" })],
    });
    expect(traceParity({ hasOld: true, parity, newInApp: false })).toBe("unsure");
  });

  it("leaves a capability whose only gaps are replaced calls as matching", () => {
    const parity = StudioParity.parse({
      capabilityId: "c",
      status: "done",
      startedAt: "2026-12-31T00:00:00.000Z",
      items: [call, item({ id: "r" })],
    });
    expect(traceParity({ hasOld: true, parity, newInApp: false })).toBe("matches");
    expect(traceParity({ hasOld: true, parity, newInApp: false, sameSystems: ["SIS"] })).toBe(
      "missing",
    );
  });
});
