import { existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { replaceFileSync, writeFileAtomicSync } from "../src/replace-file";
import { removeTree } from "./support/remove-tree";

/** Atomic saves on Windows, where a file another program holds can't be renamed over for a moment. */

const dir = mkdtempSync(join(tmpdir(), "cf-replace-file-"));
afterAll(() => removeTree(dir));

const busy = () =>
  Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });

describe("replaceFileSync", () => {
  it("waits out a file held for a moment, then renames", () => {
    const file = join(dir, "a.json");
    writeFileSync(file, "old");
    writeFileSync(`${file}.tmp`, "new");
    let calls = 0;
    const waits: number[] = [];
    replaceFileSync(`${file}.tmp`, file, {
      wait: (ms) => waits.push(ms),
      rename: (from, to) => {
        if (++calls < 3) throw busy();
        renameSync(from, to);
      },
    });
    expect(readFileSync(file, "utf8")).toBe("new");
    expect(waits).toEqual([20, 40]);
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it("copies over the file when it stays held, and never leaves the temp file", () => {
    const file = join(dir, "b.json");
    writeFileSync(file, "old");
    writeFileSync(`${file}.tmp`, "new");
    replaceFileSync(`${file}.tmp`, file, {
      wait: () => {},
      rename: () => {
        throw busy();
      },
    });
    expect(readFileSync(file, "utf8")).toBe("new");
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it("gives up at once on any other error, and still removes the temp file", () => {
    const file = join(dir, "c.json");
    writeFileSync(`${file}.tmp`, "new");
    const gone = Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    expect(() =>
      replaceFileSync(`${file}.tmp`, file, {
        rename: () => {
          throw gone;
        },
      }),
    ).toThrow("ENOSPC");
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it("writes a file whole", () => {
    const file = join(dir, "d.json");
    writeFileAtomicSync(file, '{"ok":true}');
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ ok: true });
  });
});
