import type { StudioChange, StudioDoc } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { dedupeChanges, settleDuplicates } from "../src/services/studio/change-dedupe";

const change = (id: string, title: string, extra: Partial<StudioChange> = {}): StudioChange =>
  ({
    id,
    runId: "r",
    op: "add-epic",
    domain: "Valuation",
    capabilityId: "c1",
    epicId: null,
    storyId: null,
    title,
    before: null,
    after: null,
    why: "",
    capability: null,
    epic: null,
    story: null,
    fields: null,
    mergeIds: [],
    sides: [],
    positions: [],
    evidence: [],
    debate: [],
    status: "pending",
    resolution: null,
    ...extra,
  }) as StudioChange;

describe("dedupeChanges", () => {
  it("merges waiting changes on the same target with nearly the same title", () => {
    const out = dedupeChanges([
      change("a", "Add epic Book site visits", { evidence: ["e1"], why: "short" }),
      change("b", "Add epic: book site visits", { evidence: ["e2"], why: "a fuller reason" }),
      change("c", "Add epic Valuer panel"),
    ]);
    expect(out.map((c) => c.id)).toEqual(["a", "c"]);
    expect(out[0]).toMatchObject({ evidence: ["e1", "e2"], why: "a fuller reason" });
  });

  it("drops a waiting change that repeats one already accepted", () => {
    const out = dedupeChanges([
      change("a", "Add epic Book site visits"),
      change("b", "Add epic Book site visits", { status: "accepted" }),
    ]);
    expect(out.map((c) => c.id)).toEqual(["b"]);
  });
});

describe("noise left out of Review", () => {
  it("drops renames and rewording, and lists them on their run", () => {
    const doc = {
      domains: [],
      scans: [{ id: "r", leftOut: [] }],
      changes: [
        change("a", "Update capability Valuation", {
          op: "edit-capability",
          fields: { name: "Valuations" },
        }),
        change("b", "Reword story Pick a slot", {
          op: "edit-story",
          before: "The broker picks a slot for the site visit",
          after: "The broker picks a time slot for the site visit",
        }),
        change("c", "Update capability Site visit", {
          op: "edit-capability",
          fields: { state: "partial" },
        }),
      ],
    } as unknown as StudioDoc;
    const out = settleDuplicates(doc);
    expect(out.changes.map((c) => c.id)).toEqual(["c"]);
    expect(out.scans[0]?.leftOut.map((l) => l.why)).toEqual(["Rename only", "Wording only"]);
  });
});
