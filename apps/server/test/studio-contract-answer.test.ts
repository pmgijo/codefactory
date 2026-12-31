import { describe, expect, it } from "vitest";
import { Sent } from "../src/services/studio/downstream";

/** An agent's answer about a call reads null text as empty, rather than losing the answer. */
describe("the answer about a call to another system", () => {
  it("reads a null target and null field texts as empty", () => {
    const got = Sent.parse({
      found: "yes",
      target: null,
      fields: [
        { name: "loanId", type: null, mapsFrom: null, differs: null, values: [{ own: null }] },
      ],
    });
    expect(got.target).toBe("");
    expect(got.fields[0]?.type).toBe("");
    expect(got.fields[0]?.values[0]?.own).toBe("");
    expect(Sent.parse({ found: "no" }).target).toBe("");
  });
});
