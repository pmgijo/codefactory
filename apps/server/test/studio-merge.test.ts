import type { StudioDomain } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { mergeScan } from "../src/services/studio/merge";
import { ScanAnswer } from "../src/services/studio/prompts";

const story = (title: string, status: "proposed" | "accepted" | "handed" = "proposed") => ({
  id: `s-${title}`,
  title,
  summary: "",
  acceptanceCriteria: ["old"],
  status,
  issue: status === "handed" ? { number: 7, url: "u" } : null,
  handedAt: null,
  jira: null,
  fromBrainstorm: false,
});

const backlog: StudioDomain[] = [
  {
    id: "d1",
    name: "Valuation",
    summary: "",
    capabilities: [
      {
        id: "c1",
        name: "Site visit",
        summary: "",
        state: "missing",
        gap: null,
        epics: [
          {
            id: "e1",
            title: "Book site visits",
            summary: "",
            source: { kind: "code", ref: null, label: "" },
            jira: null,
            review: null,
            stories: [story("Offer slots", "accepted"), story("Flag big loans"), story("Old idea")],
          },
        ],
      },
    ],
  },
  { id: "d2", name: "Settlement", summary: "", capabilities: [] },
];

describe("mergeScan", () => {
  it("keeps ids and decided stories, rewords proposed ones and drops what's no longer proposed", () => {
    const answer = ScanAnswer.parse({
      domains: [
        {
          name: "  valuation ",
          capabilities: [
            {
              name: "Site Visit",
              state: "partial",
              gap: { impact: "low", line: "Some loans" },
              epics: [
                {
                  title: "book site visits",
                  stories: [
                    { title: "Flag big loans", acceptanceCriteria: ["new"] },
                    { title: "Offer slots", acceptanceCriteria: ["changed by scan"] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const [valuation, ...rest] = mergeScan(backlog, answer, { focus: false });
    expect(valuation?.id).toBe("d1");
    const cap = valuation?.capabilities[0];
    expect(cap).toMatchObject({ id: "c1", state: "partial", gap: { impact: "low" } });
    const stories = cap?.epics[0]?.stories ?? [];
    expect(stories.map((s) => [s.id, s.acceptanceCriteria[0], s.status])).toEqual([
      ["s-Flag big loans", "new", "proposed"],
      ["s-Offer slots", "old", "accepted"],
    ]);
    // Settlement had nothing decided and the scan left it out: gone. With a focus it stays.
    expect(rest).toEqual([]);
    expect(mergeScan(backlog, answer, { focus: true }).map((d) => d.name)).toEqual([
      "valuation",
      "Settlement",
    ]);
  });

  it("keeps a handed story the scan no longer mentions", () => {
    const withHanded = structuredClone(backlog);
    withHanded[0]?.capabilities[0]?.epics[0]?.stories.push(story("Shipped", "handed"));
    const merged = mergeScan(withHanded, ScanAnswer.parse({ domains: [] }), { focus: false });
    const titles = merged[0]?.capabilities[0]?.epics[0]?.stories.map((s) => s.title);
    expect(titles).toEqual(["Offer slots", "Shipped"]);
  });
});
