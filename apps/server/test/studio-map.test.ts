import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudioDoc } from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { stableId } from "../src/services/studio/ids";
import { adoptMap, MAP_DIR, syncMap } from "../src/services/studio/map-files";
import { removeTree } from "./support/remove-tree";

/** The accepted map in the repository, with ids that read the same on every machine. */

const at = "2026-12-28T10:00:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-studio-map-"));
afterAll(() => removeTree(dir));

const doc = StudioDoc.parse({
  projectId: "p1",
  createdAt: at,
  updatedAt: at,
  domains: [
    {
      id: "dom.valuation",
      name: "Valuation",
      capabilities: [
        {
          id: "cap.valuation-site-visit",
          name: "Site visit",
          state: "partial",
          target: "Brokers book a visit online",
          confirmed: "no",
          epics: [
            {
              id: "e1",
              title: "Book visits online",
              stories: [
                { id: "s1", title: "Pick a slot", status: "handed", factoryItemId: "item-7" },
              ],
            },
          ],
        },
      ],
    },
  ],
});

describe("Product Studio's map in the repository", () => {
  it("gives a new domain or capability an id from its name, once", () => {
    const taken = new Set(["cap.valuation-site-visit"]);
    expect(stableId("cap", "Valuation Site visit", taken)).toBe("cap.valuation-site-visit-2");
    expect(stableId("dom", "Évaluation & fees", taken)).toBe("dom.evaluation-fees");
  });

  it("writes the map, reads it back on another machine, and keeps what is local", () => {
    const written = syncMap(doc, dir, at);
    expect(written.mapSync?.hash).toBeTruthy();
    const files = readdirSync(join(dir, MAP_DIR));
    expect(files).toEqual(["valuation.json"]);
    const file = JSON.parse(readFileSync(join(dir, MAP_DIR, "valuation.json"), "utf8"));
    expect(file.capabilities[0]).toMatchObject({
      target: "Brokers book a visit online",
      confirmed: "no",
    });
    // The factory item a story was handed as belongs to this machine.
    expect(file.capabilities[0].epics[0].stories[0].factoryItemId).toBeNull();

    // Another machine, or Studio's data cleared: the map comes back from the repository.
    const fresh = StudioDoc.parse({ projectId: "p1", createdAt: at, updatedAt: at });
    const adopted = adoptMap(fresh, dir, at);
    expect(adopted.domains[0]?.capabilities[0]).toMatchObject({
      id: "cap.valuation-site-visit",
      confirmed: "no",
    });

    // A pull changes the file: this machine follows it and keeps its own hand-off.
    file.capabilities[0].name = "Site visit booking";
    writeFileSync(join(dir, MAP_DIR, "valuation.json"), JSON.stringify(file));
    const pulled = adoptMap(written, dir, at);
    const cap = pulled.domains[0]?.capabilities[0];
    expect(cap?.name).toBe("Site visit booking");
    expect(cap?.epics[0]?.stories[0]?.factoryItemId).toBe("item-7");
    // Nothing changed locally since, so nothing is written back.
    expect(syncMap(pulled, dir, at)).toBe(pulled);
  });
});
