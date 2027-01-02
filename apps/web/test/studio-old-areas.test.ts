import type { StudioLegacyModule } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { areaTiles, NOT_PLACED } from "../src/components/studio/old-app-map";

const feature = (id: string, area?: string) => ({
  id,
  rules: [],
  scope: area === undefined ? null : { area },
});
const mod = (module: string, features: ReturnType<typeof feature>[]) =>
  ({ module, features, contracts: [] }) as unknown as StudioLegacyModule;

describe("areaTiles", () => {
  it("is null until any feature has an area, so the map keeps its plain view", () => {
    expect(areaTiles([mod("a", [feature("F1"), feature("F2", "")])])).toBeNull();
  });

  it("groups features by area across modules, largest first, with what's unplaced last", () => {
    const areas = areaTiles([
      mod("lambdas/pricing", [feature("F1", "Pricing"), feature("F2", "Settlement")]),
      mod("db/migrations", [feature("F3", "Pricing"), feature("F4"), feature("F5", "")]),
    ]);
    expect(areas?.map((a) => [a.name, a.tiles.map((t) => t.f.id)])).toEqual([
      ["Pricing", ["F1", "F3"]],
      ["Settlement", ["F2"]],
      [NOT_PLACED, ["F4", "F5"]],
    ]);
    expect(areas?.[0]?.tone).not.toBe(areas?.[1]?.tone);
  });
});
