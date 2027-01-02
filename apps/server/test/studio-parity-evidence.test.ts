import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StudioParityItem } from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { ruleIdIn } from "../src/services/studio/parity-answer";
import { isProofPath, UNSURE, unsureOf } from "../src/services/studio/parity-evidence";
import { removeTree } from "./support/remove-tree";

/** A compare verdict needs a real file on each side; otherwise it is Unsure. */

const dir = mkdtempSync(join(tmpdir(), "cf-evidence-"));
afterAll(() => removeTree(dir));
const legacy = join(dir, "old");
const current = join(dir, "new");
for (const f of [
  "old/src/Rules.java",
  "old/env.properties",
  "new/src/rules.ts",
  "new/src/rules.test.ts",
  "new/db/seeds/loan-statuses.json",
  "old/db/seeds/loan-statuses.json",
]) {
  mkdirSync(join(dir, f, ".."), { recursive: true });
  writeFileSync(join(dir, f), "x");
}
const roots = { current, legacy };
const point = (over: Partial<StudioParityItem>) =>
  ({
    id: "p",
    subject: "s",
    kind: "rule",
    result: "matches",
    contractId: "",
    legacy: { path: "src/Rules.java", line: 1 },
    current: { path: "src/rules.ts", line: 1 },
    wide: false,
    unsure: null,
    ...over,
  }) as StudioParityItem;

describe("evidence behind a compare verdict", () => {
  it("holds with a real file on each side", () => {
    expect(unsureOf(point({}), roots)).toBeNull();
  });

  it("is unsure on a folder, a test file or a config file standing in for code", () => {
    expect(unsureOf(point({ current: { path: "src", line: null } }), roots)).toBe(UNSURE.noNew);
    expect(unsureOf(point({ current: { path: "src/rules.test.ts", line: 1 } }), roots)).toBe(
      UNSURE.noNew,
    );
    expect(
      unsureOf(point({ result: "different", legacy: { path: "env.properties", line: 3 } }), roots),
    ).toBe(UNSURE.config);
    expect(isProofPath("in-config/env/environment.properties")).toBe(false);
    expect(isProofPath("src/main/java/RoutingRules.java")).toBe(true);
    expect(isProofPath("src/test/java/RoutingRulesTest.java")).toBe(false);
  });

  it("calls a point missing only once the whole new app was searched", () => {
    const missing = point({ result: "missing", current: null });
    expect(unsureOf(missing, roots)).toBe(UNSURE.newNotSearched);
    expect(unsureOf({ ...missing, wide: true }, roots)).toBeNull();
    const onlyNew = point({ result: "only-new", legacy: null });
    expect(unsureOf(onlyNew, roots)).toBe(UNSURE.oldNotSearched);
    expect(unsureOf({ ...onlyNew, wide: true }, roots)).toBeNull();
  });

  it("counts seed data as evidence on the new side only, and reads rule ids loosely", () => {
    const seed = { path: "db/seeds/loan-statuses.json", line: 1 };
    expect(unsureOf(point({ current: seed }), roots)).toBeNull();
    expect(unsureOf(point({ legacy: seed }), roots)).toBe(UNSURE.config);
    expect(isProofPath("db/seeds/loan-statuses.json")).toBe(false);
    expect(isProofPath("prisma/seed.ts")).toBe(true);
    expect(isProofPath("config/app.json")).toBe(false);
    const ids = ["BR-LOANS-001", "BR-LOANS-010"];
    expect(ruleIdIn("br-loans-1", ids)).toBe("BR-LOANS-001");
    expect(ruleIdIn("Rule BR LOANS 010", ids)).toBe("BR-LOANS-010");
    expect(ruleIdIn("BR-LOANS-002", ids)).toBeNull();
    expect(ruleIdIn(null, ids)).toBeNull();
  });
});
