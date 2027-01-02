import { describe, expect, it } from "vitest";
import { parityGate, StudioDoc } from "../src";

const at = "2026-12-30T00:00:00.000Z";
const inv = [
  {
    module: "apps/old",
    code: "OLD",
    scannedAt: at,
    features: [{ id: "F-1", name: "Capture", capabilityId: "cap.a" }],
    contracts: [],
  },
] as never;

describe("parityGate", () => {
  const base = StudioDoc.parse({
    projectId: "p",
    createdAt: at,
    updatedAt: at,
    sources: [{ id: "s1", kind: "legacy", title: "Old", path: "/old", text: "", addedAt: at }],
    domains: [{ id: "d", name: "Apply", capabilities: [{ id: "cap.a", name: "Capture" }] }],
  });

  it("waits for matching, then for the compare on the whole product only", () => {
    const matching = { ...base, legacyMatch: { status: "matching", basis: "x", at } } as StudioDoc;
    expect(parityGate(matching, inv, false)?.kind).toBe("matching");
    const matched = {
      ...base,
      legacyMatch: { ...matching.legacyMatch, status: "done" },
    } as StudioDoc;
    expect(parityGate(matched, inv, false)).toBeNull();
    expect(parityGate(matched, inv, true)).toEqual({ kind: "compare", count: 1 });
    expect(parityGate({ ...matched, sources: [] }, inv, true)).toBeNull();
  });

  it("reads an older doc with no kept tag guesses", () => {
    expect(base.tagGuessesKept).toBeNull();
  });
});

describe("what becomes of systems the old app calls", async () => {
  const { SetStudioSystemsRequest } = await import("../src");
  it("round-trips many at once, and older docs read with none dropped", () => {
    const req = { items: [{ system: "Auth", state: "dropped" as const }] };
    expect(SetStudioSystemsRequest.parse(JSON.parse(JSON.stringify(req)))).toEqual(req);
    expect(() =>
      SetStudioSystemsRequest.parse({ items: [{ system: "A", state: "gone" }] }),
    ).toThrow();
    expect(
      StudioDoc.parse({ projectId: "p", createdAt: at, updatedAt: at }).droppedSystems,
    ).toEqual([]);
  });
});
