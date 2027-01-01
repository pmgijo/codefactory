import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Project,
  type StudioDoc,
  StudioDoc as StudioDocSchema,
  StudioLegacyModule,
} from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { focusInventory, inFocusChanges } from "../src/services/studio/focus-filter";
import { readInventory, writeModule } from "../src/services/studio/legacy-files";
import { StudioScopeTagger, scopeBasis } from "../src/services/studio/scope-tagging";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** Tagging both apps by product and journey, flagging a matched pair tagged apart, and the focus. */

const at = "2026-12-29T10:00:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-scope-"));
afterAll(() => removeTree(dir));
writeModule(
  dir,
  StudioLegacyModule.parse({
    module: "loans",
    code: "LOANS",
    scannedAt: at,
    features: [{ id: "LF-1", name: "Card limit", capabilityId: "cap.limit" }],
  }),
);

function setup() {
  let saved: StudioDoc = StudioDocSchema.parse({
    projectId: "p1",
    createdAt: at,
    updatedAt: at,
    legacyMatch: { status: "done", basis: "b1", at },
    domains: [
      { id: "d", name: "Lending", capabilities: [{ id: "cap.limit", name: "Top-up amount" }] },
    ],
  });
  const store = {
    find: () => saved,
    save: (d: StudioDoc) => {
      saved = d;
      return d;
    },
    answer: () => undefined,
    keepAnswer: () => {},
  } as unknown as StudioStore;
  const studio = new StudioService({
    store,
    project: () => ({ id: "p1", kind: "local", path: dir }) as unknown as Project,
    complete: async () =>
      JSON.stringify({
        items: [
          { n: 1, product: "Credit card", journey: "Servicing", confidence: "high" },
          { n: 2, product: "Home loan", journey: "Top-up", confidence: "high" },
        ],
      }),
    enabled: () => true,
  } as never);
  return { studio, doc: () => saved };
}

describe("tagging by product and journey", () => {
  it("tags both apps from what was read, and flags a matched pair tagged apart", async () => {
    const { studio, doc } = setup();
    const tagger = studio.scope as unknown as {
      tagAll: (id: string) => Promise<void>;
      crossCheck: (id: string) => void;
    };
    await tagger.tagAll("p1");
    tagger.crossCheck("p1");
    const f = readInventory(dir)[0]?.features[0];
    expect(f?.scope).toMatchObject({ product: "Credit card", journey: "Servicing" });
    expect(f?.scope?.flag).toContain("Top-up amount is tagged Home loan · Top-up");
    expect(doc().domains[0]?.capabilities[0]?.scope?.product).toBe("Home loan");
    expect(tagger instanceof StudioScopeTagger).toBe(true);
  });

  it("keeps planning and the hand-off to the focus, without retiring anything", () => {
    const { studio } = setup();
    studio.update("p1", (d) => ({
      ...d,
      focus: { label: "Home loan top-up", products: ["Home loan"], journeys: [], proposed: false },
    }));
    const d = studio.doc("p1");
    const inv = focusInventory(d, readInventory(dir));
    expect(inv[0]?.features).toEqual([]);
    expect(readInventory(dir)[0]?.features[0]?.treatment).toBeNull();
    const capOut = {
      ...d,
      domains: d.domains.map((x) => ({
        ...x,
        capabilities: x.capabilities.map((c) => ({
          ...c,
          scope: {
            product: "Credit card",
            journey: "",
            shared: false,
            confidence: "high" as const,
            confirmed: true,
            flag: null,
          },
        })),
      })),
    };
    expect(inFocusChanges(capOut, [{ capabilityId: "cap.limit" }, { capabilityId: null }])).toEqual(
      [{ capabilityId: null }],
    );
  });
});

describe("a tagging pass that runs again", () => {
  it("asks only what has no tag yet, and keeps its fingerprint when features are retired", async () => {
    const own = mkdtempSync(join(tmpdir(), "cf-scope-again-"));
    const tagged = {
      product: "Credit card",
      journey: "Servicing",
      shared: false,
      confidence: "high",
      confirmed: false,
      flag: null,
    };
    writeModule(
      own,
      StudioLegacyModule.parse({
        module: "cards",
        code: "CARDS",
        scannedAt: at,
        features: [
          { id: "LF-1", name: "Card limit", scope: tagged },
          { id: "LF-2", name: "Balance transfer" },
        ],
      }),
    );
    let saved: StudioDoc = StudioDocSchema.parse({
      projectId: "p2",
      createdAt: at,
      updatedAt: at,
      legacyMatch: { status: "done", basis: "b1", at },
      domains: [
        {
          id: "d",
          name: "Cards",
          capabilities: [{ id: "cap.bt", name: "Transfers", scope: tagged }],
        },
      ],
    });
    const prompts: string[] = [];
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
      project: () => ({ id: "p2", kind: "local", path: own }) as unknown as Project,
      complete: async (_job: string, _system: string, prompt: string) => {
        prompts.push(prompt);
        return JSON.stringify({
          items: [{ n: 1, product: "Credit card", journey: "Transfer", confidence: "high" }],
        });
      },
      enabled: () => true,
    } as never);
    const basis = scopeBasis(saved);
    await (studio.scope as unknown as { tagAll: (id: string) => Promise<void> }).tagAll("p2");
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Balance transfer");
    expect(prompts[0]).not.toContain("Card limit");
    const features = readInventory(own)[0]?.features ?? [];
    expect(features.find((f) => f.id === "LF-2")?.scope?.journey).toBe("Transfer");
    expect(features.find((f) => f.id === "LF-1")?.scope?.journey).toBe("Servicing");
    // A second pass finds nothing left to ask.
    await (studio.scope as unknown as { tagAll: (id: string) => Promise<void> }).tagAll("p2");
    expect(prompts).toHaveLength(1);
    // Retiring a feature leaves the fingerprint as it was.
    writeModule(own, {
      ...(readInventory(own)[0] as StudioLegacyModule),
      features: features.map((f) => (f.id === "LF-1" ? { ...f, treatment: "retire" as const } : f)),
    });
    expect(scopeBasis(saved)).toBe(basis);
    removeTree(own);
  });
});
