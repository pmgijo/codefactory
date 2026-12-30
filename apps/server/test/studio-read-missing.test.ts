import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readText, takeMissing } from "../src/services/studio/material";

describe("readText", () => {
  it("skips a file that is gone, and the run that asked collects it", () => {
    const root = mkdtempSync(join(tmpdir(), "cf-missing-"));
    try {
      writeFileSync(join(root, "here.js"), "const a = 1;\n");
      const since = Date.now();
      expect(readText(join(root, "here.js"), 1_000)).toContain("const a");
      expect(readText(join(root, "gone.js"), 1_000)).toBe("");
      expect(takeMissing(root, since)).toEqual([join(root, "gone.js")]);
      expect(takeMissing(root, since)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
