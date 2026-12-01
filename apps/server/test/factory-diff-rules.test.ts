import { DIFF_FINDINGS_MAX } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import {
  addedLines,
  type DiffFile,
  diffFindingKey,
  diffRules,
  isGateConfigFile,
  reversePatches,
} from "../src/services/factory/diff-rules";

/**
 * The diff rules (§10.1, Gates on the pull request): what a pull request's own lines did to make
 * a gate pass. Only added lines count; an allowance names one exact finding.
 */

const patch = (...lines: string[]) => ["@@ -10,3 +10,4 @@ function f() {", ...lines].join("\n");
const file = (path: string, body: string | null, extra: Partial<DiffFile> = {}): DiffFile => ({
  path,
  status: "modified",
  patch: body,
  ...extra,
});
const run = (files: DiffFile[], expected?: DiffFile[]) =>
  diffRules(files, { complete: true, ...(expected ? { expected } : {}) });
const found = (files: DiffFile[], expected?: DiffFile[]) =>
  run(files, expected).findings.map((f) => `${f.rule} ${f.path}:${f.line ?? "-"} ${f.text}`);

describe("reading a patch", () => {
  it("numbers added lines as they are in the file at the head", () => {
    const body = [
      "@@ -1,3 +1,4 @@",
      " a",
      "+b",
      "-c",
      " d",
      "+e",
      "\\ No newline at end of file",
      "@@ -40,2 +41,3 @@ later",
      " x",
      "+y",
    ].join("\n");
    expect(addedLines(body)).toEqual([
      { line: 2, text: "b" },
      { line: 4, text: "e" },
      { line: 42, text: "y" },
    ]);
    // A file header before the first hunk is no content.
    expect(addedLines("+++ b/src/a.ts\n@@ -0,0 +1 @@\n+one")).toEqual([{ line: 1, text: "one" }]);
  });
});

describe("a new suppression", () => {
  it("is found on an added line, in code and in tests", () => {
    const body = patch(" const a = 1;", "+// @ts-ignore", "+const b: string = a;");
    expect(found([file("src/a.ts", body)])).toEqual(["suppression src/a.ts:11 // @ts-ignore"]);
    for (const text of [
      "// eslint-disable-next-line no-console",
      "/* oxlint-disable */",
      "// biome-ignore lint/suspicious/noExplicitAny: later",
      "// @ts-expect-error",
      "// @ts-nocheck",
    ]) {
      expect(found([file("src/a.test.ts", patch(`+${text}`))])).toHaveLength(1);
    }
  });

  it("is not found on a removed or an unchanged line", () => {
    const body = patch(" // @ts-ignore", "-// eslint-disable-next-line", "+const a = 1;");
    expect(found([file("src/a.ts", body)])).toEqual([]);
  });
});

describe("tests switched off", () => {
  it("finds skipped, focused and to-do tests in test files only", () => {
    const body = patch(
      '+it.skip("a", () => {});',
      '+describe.only("b", () => {});',
      '+test.todo("c");',
      '+xit("d", () => {});',
      '+xdescribe("e", () => {});',
      '+it.each([1])("f", () => {});',
    );
    expect(found([file("src/a.test.ts", body)]).map((f) => f.split(" ")[0])).toEqual([
      "tests_off",
      "tests_off",
      "tests_off",
      "tests_off",
      "tests_off",
    ]);
    // The same words in code are no test: `stream.skip(5)`, a method called `only`.
    expect(found([file("src/a.ts", patch("+stream.skip(5);", "+it.skip(x);"))])).toEqual([]);
  });

  it("finds a deleted test file, and not a renamed one", () => {
    const gone = file("src/a.test.ts", "@@ -1,2 +0,0 @@\n-a\n-b", { status: "removed" });
    expect(found([gone])).toEqual(["tests_off src/a.test.ts:- Test file deleted"]);
    const moved = file("src/b.test.ts", null, {
      status: "renamed",
      previousPath: "src/a.test.ts",
      changes: 0,
    });
    expect(run([moved])).toEqual({ findings: [], unchecked: [], partial: false });
    // Deleted code is no test switched off.
    expect(found([file("src/a.ts", "@@ -1 +0,0 @@\n-a", { status: "removed" })])).toEqual([]);
  });
});

describe("a weakened gate config", () => {
  it("knows the lint, TypeScript and test-runner config files by name, at any depth", () => {
    for (const path of [
      ".eslintrc.json",
      "eslint.config.mjs",
      "biome.json",
      "packages/web/biome.jsonc",
      ".oxlintrc.json",
      "tsconfig.json",
      "apps/web/tsconfig.app.json",
      "vitest.config.ts",
      "vitest.workspace.ts",
      "jest.config.js",
      "playwright.config.ts",
      ".mocharc.yml",
    ]) {
      expect(isGateConfigFile(path), path).toBe(true);
    }
    for (const path of ["src/config.ts", "package.json", "tsconfig.ts", "docs/eslint.config.md"])
      expect(isGateConfigFile(path), path).toBe(false);
  });

  it("is one finding per file, and another once the change to it changes", () => {
    const first = file("biome.json", patch('+  "noExplicitAny": "off"'));
    const [a] = run([first]).findings;
    expect(a).toMatchObject({ rule: "gate_config", path: "biome.json", line: null });
    // The same change with its hunk elsewhere (the default branch moved) is the same finding.
    const moved = file("biome.json", '@@ -90,3 +92,4 @@\n+  "noExplicitAny": "off"');
    expect(run([moved]).findings[0]?.key).toBe(a?.key);
    const more = file("biome.json", patch('+  "noExplicitAny": "off"', '+  "noConsole": "off"'));
    expect(run([more]).findings[0]?.key).not.toBe(a?.key);
  });
});

describe("a placeholder", () => {
  it("is found in code, and left alone in tests, prose and config", () => {
    const body = patch('+  throw new Error("Not implemented");', "+  // TODO: implement retries");
    expect(found([file("src/a.ts", body)])).toEqual([
      'placeholder src/a.ts:10 throw new Error("Not implemented");',
      "placeholder src/a.ts:11 // TODO: implement retries",
    ]);
    expect(
      found([file("src/lib.rs", patch("+    todo!()", "+    unimplemented!()"))]),
    ).toHaveLength(2);
    for (const path of ["src/a.test.ts", "docs/plan.md", "package.json"])
      expect(found([file(path, body)]), path).toEqual([]);
    // A to-do that isn't about implementing is no placeholder.
    expect(found([file("src/a.ts", patch("+// TODO: rename this"))])).toEqual([]);
  });
});

describe("what the rules couldn't read", () => {
  it("lists a changed file GitHub sent no patch for, and says when the list is cut short", () => {
    const binary = file("assets/logo.png", null, { changes: 0, status: "added" });
    const large = file("src/generated.ts", null, { changes: 9000 });
    const unknown = file("src/other.ts", null);
    expect(run([binary, large, unknown])).toEqual({
      findings: [],
      unchecked: ["src/generated.ts", "src/other.ts"],
      partial: false,
    });
    expect(diffRules([], { complete: false }).partial).toBe(true);
  });

  it("keeps at most the findings it has room for, and says there were more", () => {
    const lines = Array.from({ length: DIFF_FINDINGS_MAX + 5 }, (_, i) => `+// @ts-ignore ${i}`);
    const out = run([file("src/a.ts", patch(...lines))]);
    expect(out.findings).toHaveLength(DIFF_FINDINGS_MAX);
    expect(out.partial).toBe(true);
  });
});

describe("one exact finding", () => {
  const key = (body: string, path = "src/a.ts") =>
    run([file(path, body)]).findings.map((f) => f.key);

  it("keeps its key when the file changes elsewhere, and loses it when the line changes", () => {
    const [first] = key(patch("+// @ts-ignore"));
    expect(first).toBe(diffFindingKey("suppression", "src/a.ts", "// @ts-ignore", 1));
    // Further down the file, and indented otherwise: the same line.
    expect(key("@@ -80,2 +95,3 @@\n context\n+    // @ts-ignore")).toEqual([first]);
    expect(key(patch("+// @ts-ignore: upstream types"))).not.toEqual([first]);
    expect(key(patch("+// @ts-ignore"), "src/b.ts")).not.toEqual([first]);
  });

  it("tells identical lines of one file apart, so one more of them is a new finding", () => {
    const two = key(patch("+// @ts-ignore", "+const a = b;", "+// @ts-ignore"));
    expect(two).toHaveLength(2);
    expect(new Set(two).size).toBe(2);
    expect(two[0]).toBe(key(patch("+// @ts-ignore"))[0]);
  });
});

describe("a revert", () => {
  // The merge removed a suppression and a skipped test, and deleted a test file.
  const merged: DiffFile[] = [
    file("src/a.ts", "@@ -5,3 +5,2 @@\n const a = 1;\n-// @ts-ignore\n const b: string = a;"),
    file("src/a.test.ts", '@@ -3,1 +3,1 @@\n-it.skip("a", () => {});\n+it("a", () => {});'),
    file("src/old.test.ts", null, { status: "added", changes: 4 }),
  ];
  const exact = reversePatches(merged);

  it("finds nothing in what is exactly the reverse of the merge", () => {
    // The reverse restores the suppression and the skip: lines that were reviewed before.
    expect(exact.map((f) => f.status)).toEqual(["modified", "modified", "removed"]);
    expect(found(exact)).toHaveLength(3);
    expect(found(exact, exact)).toEqual([]);
  });

  it("reads what the revert agent changed beyond the reverse", () => {
    const extra = exact.map((f) =>
      f.path === "src/a.ts" ? { ...f, patch: `${f.patch}\n+// eslint-disable-next-line` } : f,
    );
    extra.push(file("src/b.ts", patch("+// @ts-nocheck")));
    expect(found(extra, exact)).toEqual([
      "suppression src/a.ts:8 // eslint-disable-next-line",
      "suppression src/b.ts:10 // @ts-nocheck",
    ]);
    // One more of a line the reverse restores once is the agent's own.
    const twice = exact.map((f) =>
      f.path === "src/a.ts" ? { ...f, patch: `${f.patch}\n+// @ts-ignore` } : f,
    );
    expect(found(twice, exact)).toEqual(["suppression src/a.ts:8 // @ts-ignore"]);
  });
});
