import { describe, expect, it } from "vitest";
import { parityResults, StudioParity, traceParity } from "../src";

/** The heat map reads each capability's saved results, also while it is being compared again. */

const entry = (over: Partial<StudioParity>) =>
  StudioParity.parse({
    capabilityId: "c1",
    status: "done",
    startedAt: "2027-01-02T06:51:00.000Z",
    items: [{ id: "p", subject: "Top-up limit", kind: "rule", result: "missing", wide: true }],
    ...over,
  });

describe("saved compare results", () => {
  it("stay on the map while the capability is compared again", () => {
    const again = entry({ status: "checking", before: "done" });
    expect(parityResults(again)).toBe(again);
    expect(traceParity({ hasOld: true, parity: again, newInApp: false })).toBe("missing");
  });

  it("don't show for a first compare still running or one that failed", () => {
    expect(parityResults(entry({ status: "checking", before: null }))).toBeNull();
    expect(parityResults(entry({ status: "failed" }))).toBeNull();
    expect(
      traceParity({
        hasOld: true,
        parity: entry({ status: "checking", before: null }),
        newInApp: false,
      }),
    ).toBe("not-compared");
  });
});
