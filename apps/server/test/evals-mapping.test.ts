import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAPPING_NONE } from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { EvalsService } from "../src/services/evals/evals-service";
import type { MappingPort } from "../src/services/evals/mapping-store";
import { removeTree } from "./support/remove-tree";

/** The feature-to-capability ground truth: imported, reviewed one or many at once, and scored. */

const dir = mkdtempSync(join(tmpdir(), "cf-mapping-"));
afterAll(() => removeTree(dir));

describe("mapping ground truth", () => {
  it("imports drafts, keeps reviews on a new import, confirms many, and scores matching", () => {
    const port: MappingPort = {
      options: () => [{ capabilityId: "a", name: "A", area: "Area" }],
      matched: () =>
        new Map<string, string | null>([
          ["LF-1", "a"],
          ["LF-2", "a"],
        ]),
    };
    const evals = new EvalsService({ dir, checks: () => [], mapping: port });
    const draft = (id: string, to: string) => ({
      id,
      feature: id,
      module: "m",
      draft: to,
      confidence: "high" as const,
      why: "",
    });
    evals.importMapping("p1", {
      items: [draft("LF-1", "a"), draft("LF-2", MAPPING_NONE), draft("LF-3", "a")],
    });
    expect(evals.view("p1")).toMatchObject({
      mappingScore: null,
      mappingOptions: [{ capabilityId: "a" }],
    });
    evals.reviewMapping("p1", { itemId: "LF-2", review: "right", truth: null, note: "" });
    evals.importMapping("p1", { items: [draft("LF-2", "a")] });
    expect(evals.view("p1").mapping?.items.find((i) => i.id === "LF-2")?.review).toBe("right");
    evals.confirmMapping("p1", { itemIds: ["LF-1", "LF-2", "LF-3"] });
    const view = evals.view("p1");
    expect(view.mapping?.items.every((i) => i.review === "right")).toBe(true);
    // LF-1 right; LF-2 was drafted "a" again but the review stands on the new draft; LF-3 left out.
    expect(view.mappingScore).toMatchObject({ total: 3, right: 2, leftOut: 1 });
    expect(() =>
      evals.reviewMapping("p1", { itemId: "nope", review: null, truth: null, note: "" }),
    ).toThrow(/No such mapping item/);
  });
});
