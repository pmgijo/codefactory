import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type FactoryItem,
  type Project,
  type StudioDoc,
  StudioDoc as StudioDocSchema,
  StudioLegacyModule,
} from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { itemLegacyBrief } from "../src/services/studio/item-legacy";
import { writeModule } from "../src/services/studio/legacy-files";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** The old app's rules reach any factory item that touches what they cover, not only Studio's. */

const at = "2026-12-29T10:00:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-item-legacy-"));
mkdirSync(join(dir, "legacy"));
afterAll(() => removeTree(dir));

writeModule(
  dir,
  StudioLegacyModule.parse({
    module: "offers",
    code: "OFF",
    scannedAt: at,
    features: [
      {
        id: "OFF-F1",
        name: "Top-up offer",
        capabilityId: "cap.offer",
        treatment: "carry",
        rules: [
          {
            id: "OFF-R1",
            statement: "A top-up over $1m needs a site visit",
            code: { path: "Offer.java", line: 40 },
          },
          { id: "OFF-R2", statement: "Fax the broker", status: "retired", reason: "No fax" },
        ],
      },
    ],
  }),
);

function setup() {
  const saved: StudioDoc = StudioDocSchema.parse({
    projectId: "p1",
    createdAt: at,
    updatedAt: at,
    sources: [{ id: "old", kind: "legacy", title: "Old app", path: "legacy", addedAt: at }],
    evidence: [
      {
        id: "e1",
        sourceId: "code",
        location: "apps/offer/src/offer.ts:12",
        claim: "Makes offers",
        at,
      },
    ],
    domains: [
      {
        id: "d",
        name: "Offers",
        capabilities: [{ id: "cap.offer", name: "Top-up offers", evidence: ["e1"] }],
      },
    ],
  });
  const store = { find: () => saved, save: (d: StudioDoc) => d } as unknown as StudioStore;
  const project = { id: "p1", kind: "local", path: dir } as unknown as Project;
  return new StudioService({
    store,
    project: () => project,
    complete: async () => null,
    enabled: () => true,
  });
}

const item = (over: Partial<FactoryItem>) =>
  ({
    projectId: "p1",
    source: "sonar",
    title: "Fix",
    summary: "",
    acceptanceCriteria: [],
    ...over,
  }) as FactoryItem;

describe("old-app rules in any factory item's brief", () => {
  it("adds the rules behind the files a Sonar fix names, with ids and where in the old code", () => {
    const brief = itemLegacyBrief(
      setup(),
      item({ summary: "Cognitive complexity too high in apps/offer/src/offer.ts:88" }),
    );
    expect(brief).toContain("This work touches Top-up offers");
    expect(brief).toContain(
      "[OFF-R1] A top-up over $1m needs a site visit (legacy: Offer.java:40)",
    );
    expect(brief).toContain("[OFF-R2] Fax the broker: No fax");
    expect(brief).toContain("The old app's code is at");
  });

  it("adds nothing for Studio's own stories, or work that touches none of it", () => {
    expect(
      itemLegacyBrief(setup(), item({ source: "studio", summary: "apps/offer/src/offer.ts" })),
    ).toBe("");
    expect(itemLegacyBrief(setup(), item({ summary: "Bump a dependency in package.json" }))).toBe(
      "",
    );
  });
});
