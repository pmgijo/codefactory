import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  featureInFocus,
  type Project,
  type StudioDoc,
  StudioDoc as StudioDocSchema,
  StudioLegacyModule,
} from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { readInventory, writeModule } from "../src/services/studio/legacy-files";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** The agents' home check suggests homes and sets aside what's outside the focus; it settles nothing. */

const at = "2026-12-30T02:00:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-home-"));
afterAll(() => removeTree(dir));
writeModule(
  dir,
  StudioLegacyModule.parse({
    module: "apps/lendnet",
    code: "LN",
    scannedAt: at,
    features: [
      { id: "LF-1", name: "NICL", summary: "Net income calculator" },
      { id: "LF-2", name: "Settlement booking" },
      { id: "LF-3", name: "Rate lock", treatment: "carry" },
    ],
  }),
);

describe("the home check", () => {
  it("suggests a home with its files, sets aside what's outside the focus, and confirms nothing", async () => {
    const focus = {
      label: "Home loan top-up",
      products: ["Home loan"],
      journeys: ["Top-up"],
      proposed: false,
    };
    let saved: StudioDoc = StudioDocSchema.parse({
      projectId: "p1",
      createdAt: at,
      updatedAt: at,
      focus,
      legacyMatch: { status: "done", basis: "b1", at },
      domains: [
        { id: "d1", name: "Assess", capabilities: [{ id: "cap.svc", name: "Serviceability" }] },
      ],
    });
    const studio = new StudioService({
      store: {
        find: () => saved,
        save: (d: StudioDoc) => {
          saved = d;
          return d;
        },
        answer: () => undefined,
        keepAnswer: () => {},
      } as unknown as StudioStore,
      project: () => ({ id: "p1", kind: "local", path: dir }) as unknown as Project,
      complete: async () =>
        JSON.stringify({
          items: [
            {
              n: 1,
              fit: "in",
              id: "cap.svc",
              files: ["src/serviceability.ts"],
              reason: "NICL is net income",
            },
            { n: 2, fit: "out", id: null, files: [], reason: "Settlement isn't top-up" },
            { n: 3, fit: "in", id: null, files: [], reason: "Not built yet" },
          ],
        }),
      enabled: () => true,
    } as never);
    const home = studio.home as unknown as {
      check: (id: string, root: string, todo: unknown[]) => Promise<void>;
    };
    const todo = readInventory(dir)[0]?.features.map((f) => ({ module: "apps/lendnet", f })) ?? [];
    await home.check("p1", dir, todo);
    const [nicl, settle, lock] = readInventory(dir)[0]?.features ?? [];
    expect(nicl?.suggestedCapabilityId).toBe("cap.svc");
    expect(nicl?.capabilityId).toBeNull();
    expect(nicl?.homeCheck?.files).toEqual(["src/serviceability.ts"]);
    expect(settle?.treatment).toBeNull();
    expect(settle && featureInFocus(settle, focus)).toBe(false);
    // Under another focus it counts again.
    expect(settle && featureInFocus(settle, { ...focus, journeys: [] })).toBe(true);
    expect(lock?.treatment).toBe("carry");
    expect(lock?.homeCheck?.fit).toBe("in");
  });
});
