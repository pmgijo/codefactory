import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudioLegacyRule } from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { searchCodeByQuery } from "../src/services/studio/code-index";
import { MOCK_FILE } from "../src/services/studio/legacy-files";
import { isImplementationDetail } from "../src/services/studio/legacy-kinds";
import {
  newAppFile,
  oldCodeWords,
  phraseTerms,
  ruleQuery,
} from "../src/services/studio/parity-new-side";
import { removeTree } from "./support/remove-tree";

/** A rule is searched by its words, its names as code and the old code's names, own modules first. */

const dir = mkdtempSync(join(tmpdir(), "cf-rule-query-"));
afterAll(() => removeTree(dir));

const rule = StudioLegacyRule.parse({
  id: "BR-1",
  statement: "A first home buyer gets the grant",
  code: { path: "src/Grant.java", line: 3 },
});
const chunk = {
  parts: [
    {
      path: "src/Grant.java",
      from: 1,
      to: 5,
      text: "1: class Grant {\n2:   boolean eligible(Applicant a) {\n3:     return a.isFirstHomeBuyer && grantAmount > 0;\n4:   }\n5: }",
    },
  ],
};

describe("searching the new app for a rule", () => {
  it("joins a rule's phrases as code would name them and takes the old code's names", () => {
    expect(phraseTerms("the first home buyer")).toEqual([
      "firsthome",
      "firsthomebuyer",
      "first_home",
      "homebuyer",
      "home_buyer",
    ]);
    // The old code's identifiers split at their humps: "grantAmount" is searched as "grant".
    expect(oldCodeWords(chunk, rule)).toContain("grant");
    const q = ruleQuery(chunk, rule, ["fhbGrant"]);
    expect(q).toEqual(expect.arrayContaining(["grant", "firsthomebuyer", "fhbgrant"]));
  });

  it("never takes built, vendored or docs files as evidence, and takes seed data", () => {
    expect(newAppFile("apps/api/src/grant.ts")).toBe(true);
    expect(newAppFile("apps/web/dist/main.min.js")).toBe(false);
    expect(newAppFile("docs/grant.ts")).toBe(false);
    expect(newAppFile("db/seeds/grants.json")).toBe(true);
    expect(newAppFile("db/grants.json")).toBe(false);
  });

  it("searches the capability's own module first, then every module", async () => {
    for (const [f, text] of [
      ["apps/grants/src/grant.ts", "export const firstHomeBuyerGrant = 10000;\n"],
      ["apps/other/src/grant.ts", "// firstHomeBuyerGrant firsthomebuyergrant grant\n"],
    ] as const) {
      mkdirSync(join(dir, f, ".."), { recursive: true });
      writeFileSync(join(dir, f), text);
    }
    const units = [
      { module: "apps/grants", about: "" },
      { module: "apps/other", about: "" },
    ];
    const [hits = []] = await searchCodeByQuery(dir, units, [["firsthomebuyergrant", "grant"]], {
      prefer: ["apps/grants"],
      per: 2,
    });
    // The own module's hit gains enough to come first, though the other file names it more.
    expect(hits.map((h) => h.at)).toEqual([
      "apps/grants/src/grant.ts:1",
      "apps/other/src/grant.ts:1",
    ]);
  });

  it("tells implementation details and mock files from the product", () => {
    expect(isImplementationDetail("The dirty flag defaults to false")).toBe(true);
    expect(MOCK_FILE.test("src/mocks-data.js")).toBe(true);
    expect(MOCK_FILE.test("src/MockLender.java")).toBe(true);
    expect(MOCK_FILE.test("src/Lender.java")).toBe(false);
  });
});
