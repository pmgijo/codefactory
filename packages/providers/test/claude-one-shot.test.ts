import { describe, expect, it } from "vitest";
import { oneShotFailure } from "../src/claude/one-shot";

describe("oneShotFailure", () => {
  it("is not a failure for a successful result", () => {
    expect(oneShotFailure({ subtype: "success", is_error: false, result: "ok" })).toBeUndefined();
  });

  it("gives the reason of a failed request that still says success", () => {
    const message = { subtype: "success", is_error: true, result: "API Error: 400 bad model" };
    expect(oneShotFailure(message)).toBe("API Error: 400 bad model");
  });

  it("gives the errors of an error subtype, or the subtype when it says nothing more", () => {
    expect(oneShotFailure({ subtype: "error_during_execution", errors: ["boom"] })).toBe("boom");
    expect(oneShotFailure({ subtype: "error_max_turns" })).toBe(
      "Claude turn ended with error_max_turns",
    );
  });
});
