import { StudioChange, type StudioDoc } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { applyChange } from "../src/services/studio/changes";
import { editedChange } from "../src/services/studio/review-rework";

const doc = { domains: [] } as unknown as StudioDoc;

describe("editing a waiting change", () => {
  it("applies the person's version of a new story and keeps the panel's", () => {
    const story = { id: "s1", title: "Pick slot", acceptanceCriteria: ["A slot is held"] };
    const change = StudioChange.parse({
      id: "x",
      runId: "r",
      op: "add-story",
      capabilityId: "c1",
      epicId: "e1",
      title: "Add story Pick slot",
      after: "Pick slot",
      story,
    });
    const edited = editedChange(doc, change, {
      title: "Pick a slot a week ahead",
      summary: "",
      state: null,
      acceptanceCriteria: ["Slots show a week ahead"],
    });
    expect(edited?.original).toEqual({ title: "Add story Pick slot", after: "Pick slot" });
    expect(edited?.title).toBe("Add story Pick a slot a week ahead");
    const domains = [
      {
        id: "d1",
        name: "Valuation",
        summary: "",
        capabilities: [
          {
            id: "c1",
            name: "Site visit",
            summary: "",
            state: "partial",
            gap: null,
            decision: null,
            evidence: [],
            epics: [{ id: "e1", title: "Book", summary: "", stories: [] }],
          },
        ],
      },
    ] as unknown as StudioDoc["domains"];
    const next = applyChange(domains, edited as StudioChange);
    const added = next?.[0]?.capabilities[0]?.epics[0]?.stories[0];
    expect(added?.title).toBe("Pick a slot a week ahead");
    expect(added?.acceptanceCriteria).toEqual(["Slots show a week ahead"]);
  });

  it("refuses a question for the person", () => {
    const change = StudioChange.parse({
      id: "x",
      runId: "r",
      op: "dispute",
      title: "Who owns it?",
    });
    expect(
      editedChange(doc, change, { title: "t", summary: "", state: null, acceptanceCriteria: [] }),
    ).toBeNull();
  });
});
