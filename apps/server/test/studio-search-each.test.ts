import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { searchCodeEach } from "../src/services/studio/code-index";
import { removeTree } from "./support/remove-tree";

/** Each rule gets its own best match from one pass, so a busy rule doesn't crowd the rest out. */

const dir = mkdtempSync(join(tmpdir(), "cf-search-each-"));
afterAll(() => removeTree(dir));

describe("searching for many rules at once", () => {
  it("gives every query its best hit before any gets a second", async () => {
    mkdirSync(join(dir, "src"));
    // Many files about income; one about arrears.
    for (let k = 0; k < 6; k++)
      writeFileSync(
        join(dir, "src", `income${k}.ts`),
        Array.from({ length: 40 }, (_, i) => `const income${i} = assessIncome(salary${i});`).join(
          "\n",
        ),
      );
    writeFileSync(
      join(dir, "src", "arrears.ts"),
      "export function blockArrears(loan) {\n  return loan.arrearsDays > 30;\n}\n",
    );
    const got = await searchCodeEach(
      dir,
      [],
      [
        ["income", "salary"],
        ["arrears", "block"],
      ],
      {
        per: 2,
        maxChars: 100_000,
      },
    );
    expect(got.map((h) => h.at.split(":")[0])).toContain("src/arrears.ts");
    // Its best hit comes second, before income's second one.
    expect(got[1]?.at.startsWith("src/arrears.ts")).toBe(true);
    expect(got).toHaveLength(3);
  });
});
