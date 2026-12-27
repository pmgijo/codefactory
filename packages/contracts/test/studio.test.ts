import { describe, expect, it } from "vitest";
import { EventEnvelope, StudioDoc, StudioView } from "../src";

const at = "2026-12-27T10:00:00.000Z";

describe("Product Studio contracts", () => {
  it("fills an empty record and round-trips a full one", () => {
    const empty = StudioDoc.parse({ projectId: "p1", createdAt: at, updatedAt: at });
    expect(empty).toMatchObject({
      vision: { draft: null },
      sources: [],
      domains: [],
    });

    const doc = StudioDoc.parse({
      projectId: "p1",
      createdAt: at,
      updatedAt: at,
      vision: {
        draft: {
          paragraph: "Brokers should get a home loan decision the same day they apply.",
          contents: "# Vision\n\n## Goals\n- Same-day decisions\n",
          status: "ready",
          updatedAt: at,
        },
      },
      domains: [
        {
          id: "d1",
          name: "Valuation",
          capabilities: [
            {
              id: "c1",
              name: "External valuation",
              state: "partial",
              gap: { impact: "high", line: "Site visits are booked by email" },
              epics: [
                {
                  id: "e1",
                  title: "Book site visits",
                  source: { kind: "goal", ref: "g1", label: "Same-day decisions" },
                  stories: [
                    { id: "s1", title: "Pick a slot", acceptanceCriteria: ["A slot is held"] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(StudioDoc.parse(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(doc.domains[0]?.capabilities[0]?.epics[0]?.stories[0]?.status).toBe("proposed");
    const view = StudioView.parse({
      doc,
      vision: {
        path: ".codefactory/VISION.md",
        exists: true,
        goals: [{ id: "g1", title: "Same-day decisions" }],
      },
      progress: {},
      handoff: { ready: true, reason: null, note: null },
    });
    expect(view.doc).toEqual(doc);
  });

  it("is a known event", () => {
    const e = EventEnvelope.parse({
      seq: 1,
      sessionId: null,
      type: "studio.doc.updated",
      payload: { doc: { projectId: "p1", createdAt: at, updatedAt: at } },
      ts: at,
    });
    expect(e.type).toBe("studio.doc.updated");
  });
});
