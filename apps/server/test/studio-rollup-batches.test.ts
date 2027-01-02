import type { StudioAppProfile } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { rollUp } from "../src/services/studio/code-rollup";
import type { StudioService } from "../src/services/studio/studio-service";

/** Combining the parts into one map says which batch it is on, as the step's only progress. */

const part = (module: string): StudioAppProfile =>
  ({
    module,
    support: false,
    purpose: "",
    // Big enough that each part needs a batch of its own.
    features: [{ name: "x".repeat(120_000), at: `${module}/a.ts` }],
    unfinished: [],
  }) as unknown as StudioAppProfile;

describe("combining the parts into one map", () => {
  it("counts its batches as it goes", async () => {
    const studio = {
      complete: async () => JSON.stringify({ domains: [] }),
      deps: { store: { answer: () => undefined, keepAnswer: () => {} } },
    } as unknown as StudioService;
    const seen: string[] = [];
    await rollUp(
      studio,
      "p1",
      ["apps/a", "apps/b", "apps/c"].map(part),
      [],
      null,
      () => {},
      (n, of) => seen.push(`${n}/${of}`),
    );
    expect(seen).toEqual(["1/3", "2/3", "3/3"]);
  });
});
