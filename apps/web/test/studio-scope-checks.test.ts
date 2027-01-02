import type { StudioView } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { scopeChecks, tagFor } from "../src/components/studio/scope-checks";
import { searchFeatures } from "../src/components/studio/scope-search";

const focus = {
  label: "Home loan top-up",
  products: ["Home loan"],
  journeys: ["Top-up"],
  proposed: false,
};
const scope = (product: string, journey: string, confidence = "high", flag = "check") => ({
  product,
  journey,
  shared: false,
  confidence,
  confirmed: false,
  flag,
});
const view = (features: unknown[]) =>
  ({
    doc: {
      focus,
      domains: [
        {
          id: "d",
          name: "Lending",
          capabilities: [
            {
              id: "cap.top",
              name: "Top-up amount",
              scope: scope("Home loan", "Top-up", "high", ""),
            },
          ],
        },
      ],
    },
    legacy: { inventory: [{ module: "m", features, contracts: [] }] },
  }) as unknown as StudioView;

describe("tags to check", () => {
  it("keeps only tags that move a feature in or out of the focus, grouped by reason", () => {
    const groups = scopeChecks(
      view([
        // Tagged apart from its match, on the other side of the focus: shown.
        {
          id: "F1",
          name: "Card limit",
          capabilityId: "cap.top",
          scope: scope("Credit card", "Servicing"),
        },
        {
          id: "F2",
          name: "Card fee",
          capabilityId: "cap.top",
          scope: scope("Credit card", "Servicing"),
        },
        // A guess that keeps it out of the focus: stays quiet.
        { id: "F3", name: "New loan", scope: scope("", "Origination", "low") },
        // A guess that puts it in the focus: shown.
        { id: "F4", name: "Top-up rate", scope: scope("Home loan", "Top-up", "low") },
        // Settled already: quiet.
        { id: "F5", name: "Done", scope: { ...scope("Credit card", ""), confirmed: true } },
      ]),
    );
    expect(groups.map((g) => [g.items.length, g.items.map((i) => i.f.id)])).toEqual([
      [2, ["F1", "F2"]],
      [1, ["F4"]],
    ]);
    expect(groups[0]?.title).toContain("matched to new-app capabilities tagged Home loan · Top-up");
  });

  it("turns a one-tap choice into the tag on that side of the focus", () => {
    const [apart, guess] = scopeChecks(
      view([
        {
          id: "F1",
          name: "Card limit",
          capabilityId: "cap.top",
          scope: scope("Credit card", "Servicing"),
        },
        { id: "F4", name: "Top-up rate", scope: scope("Home loan", "Top-up", "low") },
      ]),
    );
    const a = apart?.items[0];
    const g = guess?.items[0];
    if (!a || !g) throw new Error("missing");
    expect(tagFor(a, "in", focus)).toEqual({
      product: "Home loan",
      journey: "Top-up",
      shared: false,
    });
    expect(tagFor(a, "out", focus)).toEqual({
      product: "Credit card",
      journey: "Servicing",
      shared: false,
    });
    expect(tagFor(g, "out", focus).product).toBe("Home loan");
    expect(tagFor(g, "out", focus).journey).toBe("Other");
    expect(tagFor(g, "shared", focus)).toEqual({ product: "", journey: "", shared: true });
  });

  it("has nothing to check without a focus", () => {
    const v = view([{ id: "F1", name: "x", scope: scope("Home loan", "Top-up", "low") }]);
    expect(scopeChecks({ ...v, doc: { ...v.doc, focus: null } } as StudioView)).toEqual([]);
  });
});

describe("searching old features to tag them at once", () => {
  it("matches every word in the name or description, and skips what isn't applicable", () => {
    const v = view([
      { id: "F1", name: "Top-up rate", summary: "Prices a home loan top-up", scope: null },
      { id: "F2", name: "Card fee", summary: "Annual fee for a card", scope: null },
      { id: "F3", name: "Old top-up", summary: "home loan", treatment: "retire", scope: null },
    ]);
    expect(searchFeatures(v, "home top-up").map((m) => m.f.id)).toEqual(["F1"]);
    expect(searchFeatures(v, "FEE").map((m) => m.f.id)).toEqual(["F2"]);
    expect(searchFeatures(v, "  ")).toEqual([]);
  });
});
