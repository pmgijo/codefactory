import { AddStudioReadSourceRequest, StudioDoc } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { readingFor, sourceUses, styleLines } from "../src/services/studio/source-use";
import { gapEvidence } from "../src/services/studio/synth-prompts";

const at = "2026-12-28T06:00:00.000Z";
const source = (id: string, over: object) => ({
  id,
  kind: "read",
  title: id,
  addedAt: at,
  ...over,
});
const doc = StudioDoc.parse({
  projectId: "p",
  createdAt: at,
  updatedAt: at,
  sources: [
    source("asks", {}),
    source("look", { use: "style", useNote: "Match its cards", url: "https://example.org/" }),
    source("about", { use: "background" }),
    source("live", { kind: "site" }),
  ],
  evidence: ["asks", "look", "about", "live"].map((id) => ({
    id: `e-${id}`,
    sourceId: id,
    claim: `Claim of ${id}`,
    at,
  })),
});

describe("what a source is for", () => {
  it("lets only needs, rules and the live app point at a gap", () => {
    expect(gapEvidence(doc).map((e) => e.sourceId)).toEqual(["asks", "live"]);
  });

  it("gives style and background to the panel as guidance, and style to the builder", () => {
    const uses = sourceUses(doc);
    expect(uses).toContain('- look: a style to follow ("Match its cards")');
    expect(uses).toContain("- Claim of about");
    expect(styleLines(doc)).toEqual([
      "- look: Match its cards (https://example.org/)",
      "  - Claim of look",
    ]);
  });

  it("reads a source for its purpose, with the person's note", () => {
    expect(readingFor({ use: "style", useNote: "Only the header" })).toMatch(
      /look, read and behave[\s\S]*Only the header/,
    );
  });

  it("takes the purpose with the request, and needs without one", () => {
    const req = { from: "link", url: "https://example.org/" };
    expect(AddStudioReadSourceRequest.parse(req)).toMatchObject({ use: "needs", useNote: "" });
    expect(AddStudioReadSourceRequest.parse({ ...req, use: "style" })).toMatchObject({
      ...req,
      use: "style",
    });
  });
});
