import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Project,
  type StudioDoc,
  StudioDoc as StudioDocSchema,
  StudioLegacyModule,
} from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { readInventory, writeModule } from "../src/services/studio/legacy-files";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** Old features already tagged get a business area in a light pass, and keep it when tagged again. */

const at = "2026-12-30T02:00:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-areas-"));
afterAll(() => removeTree(dir));
const tagged = { product: "Home loan", journey: "Top-up", shared: false, confidence: "high" };
writeModule(
  dir,
  StudioLegacyModule.parse({
    module: "lambdas/pricing",
    code: "PRICING",
    scannedAt: at,
    features: [
      { id: "LF-1", name: "Rate lookup", scope: tagged },
      { id: "LF-2", name: "Fee table", scope: { ...tagged, area: "Pricing" } },
      { id: "LF-3", name: "Not tagged yet" },
    ],
  }),
);

describe("placing old features in business areas", () => {
  it("fills only the missing areas, keeps the tags, and keeps areas when tagged again", async () => {
    let saved: StudioDoc = StudioDocSchema.parse({
      projectId: "p1",
      createdAt: at,
      updatedAt: at,
      legacyMatch: { status: "done", basis: "b1", at },
    });
    const asked: string[] = [];
    const studio = new StudioService({
      store: {
        find: () => saved,
        save: (d: StudioDoc) => {
          saved = d;
          return d;
        },
        answer: () => undefined,
        keepAnswer: () => {},
      } as unknown as StudioStore,
      project: () => ({ id: "p1", kind: "local", path: dir }) as unknown as Project,
      complete: async (job: string, _system: string, prompt: string) => {
        asked.push(prompt);
        return job === "studio.scope.area"
          ? JSON.stringify({ items: [{ n: 1, area: "Pricing" }] })
          : JSON.stringify({ items: [{ n: 1, product: "Home loan", journey: "Top-up" }] });
      },
      enabled: () => true,
    } as never);
    const tagger = studio.scope as unknown as {
      areas: (id: string) => Promise<void>;
      tagAll: (id: string) => Promise<void>;
    };
    await tagger.areas("p1");
    const [one, two, three] = readInventory(dir)[0]?.features ?? [];
    expect(one?.scope).toMatchObject({ ...tagged, area: "Pricing" });
    expect(two?.scope?.area).toBe("Pricing");
    expect(three?.scope).toBeNull();
    // Only the feature without an area was asked about, and the known name was offered.
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("Rate lookup");
    expect(asked[0]).not.toContain("Fee table");
    expect(asked[0]).toContain("Reuse these names where they fit: Pricing");
    asked.length = 0;
    await tagger.tagAll("p1");
    expect(asked[0]).not.toContain("business area");
    expect(readInventory(dir)[0]?.features[0]?.scope?.area).toBe("Pricing");
  });
});
