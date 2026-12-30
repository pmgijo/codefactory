import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Project, type StudioDoc, StudioDoc as StudioDocSchema } from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** Saving the vision from Studio stays on this computer, refuses to empty it, and can be undone. */

const at = "2026-12-30T02:00:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-vision-"));
afterAll(() => removeTree(dir));
const file = join(dir, "VISION.md");
writeFileSync(file, "# Vision\n\n## Goals\n- Top-ups in a day\n");

describe("saving the vision from Studio", () => {
  it("refuses a save with no sections, saves another, and undoes it", () => {
    let saved: StudioDoc = StudioDocSchema.parse({ projectId: "p1", createdAt: at, updatedAt: at });
    const studio = new StudioService({
      store: {
        find: () => saved,
        save: (d: StudioDoc) => {
          saved = d;
          return d;
        },
        answer: () => undefined,
        keepAnswer: () => {},
        recordBytes: () => {},
        workBytes: () => 0,
      } as unknown as StudioStore,
      project: () =>
        ({ id: "p1", kind: "github", path: dir, visionPath: "VISION.md" }) as unknown as Project,
      complete: async () => "{}",
      enabled: () => true,
    } as never);
    expect(() => studio.vision.save("p1", "Just a line")).toThrow(/no sections/);
    expect(readFileSync(file, "utf8")).toContain("## Goals");
    studio.vision.save("p1", "# Vision\n\n## Goals\n- Top-ups in an hour\n");
    expect(readFileSync(file, "utf8")).toContain("in an hour");
    studio.vision.undoSave("p1");
    expect(readFileSync(file, "utf8")).toContain("in a day");
  });
});
