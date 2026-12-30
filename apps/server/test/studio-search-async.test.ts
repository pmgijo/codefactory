import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { searchCode, searchCodeAsync } from "../src/services/studio/code-index";
import { removeTree } from "./support/remove-tree";

/** The search that yields between files finds exactly what the plain one does (saved answers depend on it). */

const root = mkdtempSync(join(tmpdir(), "cf-search-"));
afterAll(() => removeTree(root));
mkdirSync(join(root, "app", "loans"), { recursive: true });
for (let i = 0; i < 45; i++)
  writeFileSync(
    join(root, "app", "loans", `topup${i}.ts`),
    `export function topup${i}() {\n  // rate lock for the top-up\n  return ${i % 3 === 0 ? "lockRate()" : "0"};\n}\n`,
  );

describe("searching the code a few files at a time", () => {
  it("answers the same as the plain search", async () => {
    const index = [{ module: "app", about: "loans top-up" }];
    const terms = ["topup", "rate", "lock"];
    expect(await searchCodeAsync(root, index, terms)).toEqual(searchCode(root, index, terms));
    expect(searchCode(root, index, terms).length).toBeGreaterThan(0);
  });
});
