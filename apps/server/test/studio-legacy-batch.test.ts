import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyFeatures } from "../src/services/studio/legacy-batch";
import { readInventory, writeModule } from "../src/services/studio/legacy-files";

const mod = (module: string, ids: string[]) => ({
  module,
  code: "MOD",
  scannedAt: "2026-12-30T00:00:00.000Z",
  features: ids.map((id) => ({ id, name: id, capabilityId: null, treatment: null })),
  contracts: [],
});

describe("applyFeatures", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  });

  it("settles many features across modules, and an undo puts them back", () => {
    const root = mkdtempSync(join(tmpdir(), "cf-batch-"));
    roots.push(root);
    writeModule(root, mod("apps/a", ["A-1", "A-2"]) as never);
    writeModule(root, mod("apps/b", ["B-1"]) as never);
    applyFeatures(root, {
      items: [
        { featureId: "A-1", capabilityId: "cap.x" },
        { featureId: "B-1", treatment: "retire", reason: "Archive only" },
      ],
    });
    const after = readInventory(root).flatMap((m) => m.features);
    expect(after.find((f) => f.id === "A-1")?.capabilityId).toBe("cap.x");
    expect(after.find((f) => f.id === "A-2")?.capabilityId).toBeNull();
    expect(after.find((f) => f.id === "B-1")).toMatchObject({
      treatment: "retire",
      retireReason: "Archive only",
    });
    applyFeatures(root, {
      items: [
        { featureId: "A-1", capabilityId: null, treatment: null, reason: null },
        { featureId: "B-1", capabilityId: null, treatment: null, reason: null },
      ],
    });
    const back = readInventory(root).flatMap((m) => m.features);
    expect(back.find((f) => f.id === "B-1")).toMatchObject({ treatment: null, retireReason: null });
    expect(back.find((f) => f.id === "A-1")?.capabilityId).toBeNull();
  });

  it("refuses an unknown feature before writing anything", () => {
    const root = mkdtempSync(join(tmpdir(), "cf-batch-"));
    roots.push(root);
    writeModule(root, mod("apps/a", ["A-1"]) as never);
    expect(() =>
      applyFeatures(root, {
        items: [
          { featureId: "A-1", capabilityId: "cap.x" },
          { featureId: "nope", capabilityId: "cap.y" },
        ],
      }),
    ).toThrow();
    expect(readInventory(root)[0]?.features[0]?.capabilityId).toBeNull();
  });
});
