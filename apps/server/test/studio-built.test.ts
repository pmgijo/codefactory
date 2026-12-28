import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Project, type StudioDoc, StudioDoc as StudioDocSchema } from "@codefactory/contracts";
import { afterAll, describe, expect, it, vi } from "vitest";
import { seedMap } from "../src/services/studio/seed-map";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** "Built" from the code, checked against the vision and confirmed by the person. */

const at = "2026-12-28T10:00:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-studio-built-"));
mkdirSync(join(dir, ".codefactory"));
writeFileSync(
  join(dir, ".codefactory", "VISION.md"),
  "# Vision\n\nBrokers book valuations online.\n\n## Goals\n\n- Book site visits online, with a slot picker\n",
);
afterAll(() => removeTree(dir));

const cap = (id: string, name: string) => ({
  id,
  name,
  state: "built" as const,
  evidence: [`ev-${id}`],
});

function setup(answer: string | null) {
  let saved: StudioDoc = StudioDocSchema.parse({
    projectId: "p1",
    createdAt: at,
    updatedAt: at,
    evidence: [
      {
        id: "ev-c1",
        sourceId: "code",
        location: "app/visits.ts:10",
        claim: "Books a visit by phone note",
        at,
      },
      { id: "ev-c2", sourceId: "code", location: "app/fees.ts:4", claim: "Works out the fee", at },
    ],
    domains: [
      { id: "d1", name: "Valuation", capabilities: [cap("c1", "Site visit"), cap("c2", "Fees")] },
    ],
  });
  const store = {
    find: () => saved,
    save: (doc: StudioDoc) => {
      saved = StudioDocSchema.parse(doc);
      return saved;
    },
    recordBytes: () => 0,
    workBytes: () => 0,
  } as unknown as StudioStore;
  const project = {
    id: "p1",
    kind: "local",
    path: dir,
    visionPath: ".codefactory/VISION.md",
    autonomyMode: "assisted",
  } as unknown as Project;
  const studio = new StudioService({
    store,
    project: () => project,
    complete: async () => answer,
    now: () => new Date(at),
    enabled: () => true,
  });
  return { studio, doc: () => saved };
}

const capOf = (doc: StudioDoc, id: string) =>
  doc.domains.flatMap((d) => d.capabilities).find((c) => c.id === id);

describe("Product Studio's built check", () => {
  it("turns a capability short of the vision into a gap to decide, and leaves one that meets it", async () => {
    const { studio, doc } = setup(
      JSON.stringify({
        items: [
          {
            id: "c1",
            target: "Brokers book a site visit online and pick a slot",
            verdict: "short",
            why: "Visits are booked by a phone note; there is no online booking",
          },
          { id: "c2", target: "Work out the valuation fee", verdict: "meets", why: "" },
        ],
      }),
    );
    studio.view("p1");
    await vi.waitFor(() => expect(capOf(doc(), "c2")?.builtCheck).not.toBeNull());
    expect(capOf(doc(), "c1")).toMatchObject({
      state: "partial",
      target: "Brokers book a site visit online and pick a slot",
      gap: { line: "Visits are booked by a phone note; there is no online booking" },
    });
    expect(capOf(doc(), "c2")).toMatchObject({ state: "built", builtCheck: { verdict: "meets" } });
    const work = doc().changes.find((c) => c.id === "built-check:c1");
    expect(work).toMatchObject({ op: "add-epic", status: "pending", capabilityId: "c1" });

    // The code calling it built again on the next run doesn't undo the check.
    expect(capOf({ ...doc(), domains: seedMap(doc()) }, "c1")?.state).toBe("partial");

    // The person says it is built after all: the gap and its work go.
    studio.built.confirm("p1", { capabilityIds: ["c1"], answer: "yes" });
    expect(capOf(doc(), "c1")).toMatchObject({ state: "built", gap: null, confirmed: "yes" });
    expect(doc().changes.some((c) => c.id === "built-check:c1")).toBe(false);

    // And says the other one isn't: it turns partly built, with its work to decide.
    studio.built.confirm("p1", { capabilityIds: ["c2"], answer: "no" });
    expect(capOf(doc(), "c2")).toMatchObject({ state: "partial", confirmed: "no" });
    expect(doc().changes.find((c) => c.id === "built-check:c2")?.status).toBe("pending");
  });
});
