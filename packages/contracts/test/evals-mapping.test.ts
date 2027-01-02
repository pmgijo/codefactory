import { describe, expect, it } from "vitest";
import {
  EvalsView,
  ImportMappingRequest,
  MAPPING_NONE,
  MappingItem,
  MappingSet,
  mappingTruth,
  scoreMapping,
} from "../src";

describe("feature to capability ground truth", () => {
  it("round-trips a set and reads views from before it", () => {
    const set = MappingSet.parse({
      importedAt: "2027-01-01T00:00:00.000Z",
      items: [
        { id: "LF-1", feature: "Limits", draft: "cap", review: "wrong", truth: MAPPING_NONE },
      ],
    });
    expect(MappingSet.parse(JSON.parse(JSON.stringify(set)))).toEqual(set);
    expect(EvalsView.parse({ projectId: "p1" })).toMatchObject({
      mapping: null,
      mappingScore: null,
      mappingOptions: [],
    });
    expect(ImportMappingRequest.safeParse({ items: [] }).success).toBe(false);
  });

  it("scores reviewed items only, telling left out, invented and misplaced apart", () => {
    const item = (id: string, over: Partial<MappingItem>) =>
      MappingItem.parse({ id, feature: id, draft: "a", ...over });
    const items = [
      item("right", { review: "right" }),
      item("left", { review: "right" }),
      item("invented", { review: "wrong", truth: MAPPING_NONE }),
      item("misplaced", { review: "wrong", truth: "b" }),
      item("open", {}),
    ];
    expect(items.map(mappingTruth)).toEqual(["a", "a", MAPPING_NONE, "b", null]);
    const s = scoreMapping(
      items,
      new Map([
        ["right", "a"],
        ["invented", "a"],
        ["misplaced", "c"],
        ["open", "z"],
      ]),
    );
    expect(s).toMatchObject({ total: 4, right: 1, leftOut: 1, invented: 1, misplaced: 1 });
    expect(s.misses.map((m) => [m.id, m.kind])).toEqual([
      ["left", "left-out"],
      ["invented", "invented"],
      ["misplaced", "misplaced"],
    ]);
  });
});
