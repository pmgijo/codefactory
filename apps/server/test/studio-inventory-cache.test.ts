import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readInventory, writeModule } from "../src/services/studio/legacy-files";

const mod = (module: string, features: number) => ({
  module,
  code: "MOD",
  scannedAt: "2026-12-30T00:00:00.000Z",
  features: Array.from({ length: features }, (_, i) => ({
    id: `F-${i}`,
    name: `Feature ${i}`,
    capabilityId: null,
  })),
  contracts: [],
});

describe("readInventory", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  });

  it("parses once and reads again only when a file changes", () => {
    const root = mkdtempSync(join(tmpdir(), "cf-inv-"));
    roots.push(root);
    writeModule(root, mod("apps/a", 2) as never);
    const first = readInventory(root);
    expect(first).toHaveLength(1);
    expect(readInventory(root)).toBe(first);
    writeModule(root, mod("apps/b", 1) as never);
    const second = readInventory(root);
    expect(second).not.toBe(first);
    expect(second.map((m) => m.module)).toEqual(["apps/a", "apps/b"]);
    writeFileSync(join(root, ".codefactory/studio/legacy/broken.json"), "{");
    expect(readInventory(root)).toHaveLength(2);
  });
});
