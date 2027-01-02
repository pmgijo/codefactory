import { StudioDoc } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { isBusyError } from "../src/replace-file";
import { parseRepairing, plainError } from "../src/services/studio/repair";

/** One over-long line an agent wrote never costs the whole record. */

const at = "2026-12-29T09:00:00.000Z";
const long =
  "A button on the offer screen that should send the offer to the broker does nothing ".repeat(6);

describe("Product Studio record repair", () => {
  it("cuts over-long notes to their limit, drops an item that can't fit, and keeps the rest", () => {
    const raw = {
      projectId: "p1",
      createdAt: at,
      updatedAt: at,
      appProfiles: [
        {
          module: "apps/offer",
          status: "done",
          at,
          unfinished: [
            { name: "Fine", at: "a.ts:1" },
            { name: long, at: "b.ts:2" },
            { name: long, at: "c.ts:3" },
          ],
          // Not even a thing with a name: dropped, the rest of the profile stays.
          features: [{ name: "Shows offers", at: "d.ts:4" }, { at: "e.ts:5" }],
        },
      ],
    };
    expect(StudioDoc.safeParse(raw).success).toBe(false);
    const { value, repaired } = parseRepairing(StudioDoc, raw);
    const profile = value.appProfiles[0];
    expect(profile?.unfinished.map((u) => u.name.length)).toEqual([4, 300, 300]);
    expect(profile?.features.map((f) => f.name)).toEqual(["Shows offers"]);
    expect(repaired).toBe(3);
  });

  it("says what went wrong in a plain line, never a validation report", () => {
    const zod = StudioDoc.safeParse({ projectId: "" }).error;
    expect(plainError(zod)).toMatch(/didn't fit/);
    const busy = Object.assign(new Error("EPERM: operation not permitted, rename"), {
      code: "EPERM",
    });
    expect(isBusyError(busy)).toBe(true);
    expect(plainError(busy)).toMatch(/kept the file busy/);
  });
});
