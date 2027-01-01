import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StudioCapability } from "@codefactory/contracts";
import {
  type Project,
  type StudioDoc,
  StudioDoc as StudioDocSchema,
  StudioLegacyModule,
} from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { readInventory, writeModule } from "../src/services/studio/legacy-files";
import { capabilityLines } from "../src/services/studio/legacy-match";
import { matchBasis, matchModules } from "../src/services/studio/legacy-matching";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** Matching the old app to the new one: only once both are read, and leftovers looked for in code. */

const at = "2026-12-29T10:00:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-legacy-match-"));
mkdirSync(join(dir, "apps", "offer"), { recursive: true });
writeFileSync(
  join(dir, "apps", "offer", "broker-fee.ts"),
  "export function brokerFee() {\n  return 0;\n}\n",
);
afterAll(() => removeTree(dir));

writeModule(
  dir,
  StudioLegacyModule.parse({
    module: "offers",
    code: "OFF",
    scannedAt: at,
    features: [{ id: "OFF-F1", name: "Broker fee", summary: "Works out the broker fee" }],
  }),
);

function setup(scan: "scanning" | "done") {
  const saved: StudioDoc = StudioDocSchema.parse({
    projectId: "p1",
    createdAt: at,
    updatedAt: at,
    codebase: { status: "done", startedAt: at, finishedAt: at },
    legacyScans: [{ module: "offers", status: scan, startedAt: at, hash: "h1" }],
    appProfiles: [{ module: "apps/offer", status: "done", purpose: "Offers and fees", at }],
    domains: [
      {
        id: "d",
        name: "Offers",
        capabilities: [{ id: "cap.fees", name: "Fees", summary: "Fees on a loan" }],
      },
    ],
  });
  const prompts: string[] = [];
  const answers: Record<string, string> = {
    "studio.legacy.match": JSON.stringify({ items: [{ n: 1, id: null }] }),
    "studio.legacy.look": JSON.stringify({ items: [{ n: 1, id: "cap.fees", sure: false }] }),
  };
  const store = {
    find: () => saved,
    save: (d: StudioDoc) => d,
    answer: () => undefined,
    keepAnswer: () => {},
  } as unknown as StudioStore;
  const project = { id: "p1", kind: "local", path: dir } as unknown as Project;
  const studio = new StudioService({
    store,
    project: () => project,
    complete: async (job: string, _system: string, prompt: string) => {
      prompts.push(prompt);
      return answers[job] ?? null;
    },
    enabled: () => true,
  } as never);
  return { studio, doc: saved, prompts };
}

describe("matching the old app to the new one", () => {
  it("waits until both apps are read", () => {
    const reading = setup("scanning");
    expect(matchBasis(reading.studio, reading.doc)).toBeNull();
    const read = setup("done");
    expect(matchBasis(read.studio, read.doc)).toMatch(/^[0-9a-f]{16}$/);
  });

  it("looks for a leftover in the new app's code, and keeps an unsure answer as the best guess", async () => {
    const { studio, prompts } = setup("done");
    const caps = studio
      .doc("p1")
      .domains.flatMap((d) => d.capabilities.map((cap) => ({ area: d.name, cap })));
    const counts = await matchModules(studio, "p1", null, caps);
    expect(counts).toEqual({ matched: 0, unclear: 1 });
    // The second look showed the agent the new app's code it found.
    expect(prompts.at(-1)).toContain("apps/offer/broker-fee.ts");
    const f = readInventory(dir)[0]?.features[0];
    expect(f).toMatchObject({ capabilityId: null, suggestedCapabilityId: "cap.fees" });
  });
});

describe("the capabilities a feature is matched against", () => {
  it("are grouped by area, each with its neighbours", () => {
    const cap = (id: string, name: string) => ({ id, name, summary: "s" }) as StudioCapability;
    const lines = capabilityLines([
      { area: "Offer", cap: cap("a", "Validate applications before offer") },
      { area: "Offer", cap: cap("b", "Build the offer") },
      { area: "Assess", cap: cap("c", "Run pre-assessment validation") },
    ]);
    expect(lines[0]).toBe("### Offer");
    expect(lines[1]).toContain("(beside it: Build the offer)");
    expect(lines).toContain("### Assess");
    expect(lines.at(-1)).not.toContain("beside it");
  });
});
