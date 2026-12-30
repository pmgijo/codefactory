import { describe, expect, it } from "vitest";
import {
  inFocus,
  SetStudioFocusRequest,
  SetStudioScopeRequest,
  StudioScope,
  scopeChoices,
} from "../src";

/** The project's focus: what is in it, shared things always, untagged things never hidden. */

const focus = {
  label: "Home loan top-up",
  products: ["Home loan"],
  journeys: ["Top-up"],
  proposed: false,
};
const tag = (product: string, journey: string, shared = false) =>
  StudioScope.parse({ product, journey, shared });

describe("the project's focus", () => {
  it("takes in its product and journey, shared things, and what isn't tagged", () => {
    expect(inFocus(tag("Home loan", "Top-up"), focus)).toBe(true);
    expect(inFocus(tag("home loan", "top-up"), focus)).toBe(true);
    expect(inFocus(tag("Home loan", "Origination"), focus)).toBe(false);
    expect(inFocus(tag("Credit card", "Top-up"), focus)).toBe(false);
    expect(inFocus(tag("", "", true), focus)).toBe(true);
    expect(inFocus(null, focus)).toBe(true);
    expect(inFocus(tag("Credit card", ""), null)).toBe(true);
    expect(inFocus(tag("Home loan", "Origination"), { ...focus, journeys: [] })).toBe(true);
  });

  it("lists the products and journeys tagged, most common first", () => {
    const c = scopeChoices([
      tag("Home loan", "Top-up"),
      tag("Home loan", "Origination"),
      tag("Credit card", ""),
      tag("", "", true),
    ]);
    expect(c.products).toEqual([
      { name: "Home loan", count: 2 },
      { name: "Credit card", count: 1 },
    ]);
    expect(c.shared).toBe(1);
  });

  it("round-trips its requests", () => {
    const f = { focus };
    expect(SetStudioFocusRequest.parse(JSON.parse(JSON.stringify(f)))).toEqual(f);
    const s = { featureId: "LF-1", product: "Home loan", journey: "Top-up", shared: false };
    expect(SetStudioScopeRequest.parse(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(() => SetStudioScopeRequest.parse({ product: "", journey: "", shared: true })).toThrow();
  });
});

describe("a scope's business area", () => {
  it("is missing on tags saved before areas, and round-trips once placed", () => {
    const old = StudioScope.parse({ product: "Home loan", journey: "Top-up", shared: false });
    expect(old.area).toBeUndefined();
    const placed = StudioScope.parse({ ...old, area: "Pricing" });
    expect(StudioScope.parse(JSON.parse(JSON.stringify(placed)))).toEqual(placed);
    expect(StudioScope.parse({ ...old, area: "" }).area).toBe("");
  });
});
