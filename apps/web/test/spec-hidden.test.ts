import type { Session } from "@codefactory/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import { setSpecHidden, specHidden } from "@/lib/spec-hidden";

type SpecOf = Pick<Session, "id" | "spec">;

function session(id: string, state: "approved" | "proposed", version = 1): SpecOf {
  return {
    id,
    spec: {
      state,
      version,
      text: "Build it",
      criteria: ["It works"],
    } as Session["spec"],
  };
}

describe("hiding an approved spec", () => {
  beforeEach(() => localStorage.clear());

  it("hides only that session's spec, and shows it again", () => {
    const a = session("a", "approved");
    setSpecHidden(a, true);
    expect(specHidden(a)).toBe(true);
    expect(specHidden(session("b", "approved"))).toBe(false);
    setSpecHidden(a, false);
    expect(specHidden(a)).toBe(false);
  });

  it("shows a revised spec again, and never hides one waiting for approval", () => {
    setSpecHidden(session("a", "approved", 1), true);
    expect(specHidden(session("a", "approved", 2))).toBe(false);
    setSpecHidden(session("a", "proposed", 2), true);
    expect(specHidden(session("a", "proposed", 2))).toBe(false);
  });
});
