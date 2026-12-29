import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { hashOfFiles, warmFingerprints } from "../src/services/studio/folders";
import { removeTree } from "./support/remove-tree";

/** Checking what changed a slice at a time gives the same fingerprints, so saved reads still match. */

const dir = mkdtempSync(join(tmpdir(), "cf-warm-"));
afterAll(() => removeTree(dir));

describe("checking what changed in the old app", () => {
  it("reports its progress and leaves every fingerprint as it was", async () => {
    const files = Array.from({ length: 450 }, (_, i) => `f${i}.ts`);
    for (const f of files) writeFileSync(join(dir, f), `export const x = "${f}";\n`);
    const before = hashOfFiles(dir, files);
    const seen: number[] = [];
    await warmFingerprints(dir, files, (done) => seen.push(done));
    expect(seen).toEqual([200, 400, 450]);
    expect(hashOfFiles(dir, files)).toBe(before);
  });
});
