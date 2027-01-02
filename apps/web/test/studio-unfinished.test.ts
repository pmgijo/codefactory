import type { StudioAppProfile } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { unfinishedOf } from "../src/components/studio/current-state-panels";

describe("unfinishedOf", () => {
  it("lists the capability's own lines, then its parts' items in the same files, once each", () => {
    const capability = {
      name: "Documents",
      summary: "",
      units: ["apps/web"],
      at: ["apps/web/src/docs.tsx:10"],
      roles: [],
      unfinished: ["Delete button does nothing"],
      reconciled: null,
      alsoIn: [],
      renamedFrom: null,
      inherits: null,
      domain: "Documents",
    };
    const profiles = [
      {
        module: "apps/web",
        unfinished: [
          { name: "Delete button does nothing", at: "apps/web/src/docs.tsx:40" },
          { name: "Upload uses made-up data", at: "apps/web/src/docs.tsx:88" },
          { name: "Elsewhere", at: "apps/web/src/other.tsx:3" },
        ],
      },
    ] as unknown as StudioAppProfile[];
    expect(unfinishedOf(capability, profiles)).toEqual([
      { text: "Delete button does nothing", at: undefined },
      { text: "Upload uses made-up data", at: "apps/web/src/docs.tsx:88" },
    ]);
  });
});
