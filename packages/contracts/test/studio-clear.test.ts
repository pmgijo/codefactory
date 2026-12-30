import { describe, expect, it } from "vitest";
import { DecideStudioChangesRequest, STUDIO_CLEARED, turnedDown } from "../src";

describe("clearing gaps from an older gap analysis", () => {
  it("round-trips clear and reopen", () => {
    for (const decision of ["clear", "reopen"] as const) {
      const req = DecideStudioChangesRequest.parse({ ids: ["c1"], decision });
      expect(DecideStudioChangesRequest.parse(JSON.parse(JSON.stringify(req)))).toEqual(req);
    }
  });

  it("doesn't count a cleared gap as turned down", () => {
    expect(turnedDown({ status: "rejected", resolution: null })).toBe(true);
    expect(turnedDown({ status: "rejected", resolution: STUDIO_CLEARED })).toBe(false);
    expect(turnedDown({ status: "pending", resolution: null })).toBe(false);
  });
});
