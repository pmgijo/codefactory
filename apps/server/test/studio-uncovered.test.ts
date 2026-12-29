import { StudioDoc } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { knownGaps, unaccounted, uncoveredWork } from "../src/services/studio/uncovered";

/** No known gap is dropped without a word: the ones no work covers become work of their own. */

const AT = "2026-12-01T10:00:00.000Z";
const cap = (id: string, state: string, impact: string | null) => ({
  id,
  name: `Cap ${id}`,
  state,
  gap: impact ? { impact, line: `Gap of ${id}` } : null,
});
const item = (id: string, state: string, dropped = false) => ({
  id,
  name: `Item ${id}`,
  state,
  note: `Lacks ${id}`,
  dropped,
});
const doc = StudioDoc.parse({
  projectId: "p",
  start: "modernise",
  createdAt: AT,
  updatedAt: AT,
  domains: [
    {
      id: "d",
      name: "Churches",
      capabilities: [
        cap("a", "partial", "high"),
        cap("b", "partial", "low"),
        cap("c", "built", null),
        cap("d", "missing", "medium"),
      ],
    },
  ],
  currentApp: {
    sourceId: "s",
    url: "https://example.org",
    status: "done",
    items: [item("x", "missing"), item("y", "unsure"), item("z", "missing", true)],
  },
});

describe("gaps outside the proposed work", () => {
  const gaps = knownGaps(doc, doc.domains);

  it("counts the map's real gaps and the old app's, not small, unsure or left-out ones", () => {
    expect(gaps.map((g) => [g.id, g.cap.name])).toEqual([
      ["G1", "Cap a"],
      ["G2", "Cap d"],
      ["G3", "Item x"],
    ]);
    expect(knownGaps({ ...doc, start: "improve" }, doc.domains)).toHaveLength(2);
  });

  it("counts all the old app does while the new one has no code, and only checked gaps after", () => {
    const app = doc.currentApp;
    if (!app) throw new Error("no current app");
    const items = [
      { ...app.items[0], state: null },
      { ...app.items[2], state: null },
    ] as typeof app.items;
    const empty = { ...doc, domains: [], currentApp: { ...app, items } };
    expect(knownGaps(empty, []).map((g) => [g.cap.name, g.cap.state])).toEqual([
      ["Item x", "missing"],
    ]);
    const codebase = { status: "done" } as unknown as typeof doc.codebase;
    expect(knownGaps({ ...empty, codebase }, [])).toEqual([]);
  });

  it("makes one piece of work for joined gaps, under the capability on the map", () => {
    const work = uncoveredWork("r", gaps, {
      work: [
        {
          title: "Open a church's page.",
          gaps: ["G3", "G1"],
          line: "",
          area: "",
          criteria: ["It opens"],
        },
        // A gap already taken, and one that doesn't exist, add nothing.
        { title: "Again", gaps: ["G1", "G9"], line: "", area: "", criteria: [] },
        { title: "Book a hall", gaps: ["G2"], line: "No hall booking.", area: "", criteria: [] },
      ],
      rest: [],
    });
    expect(work.map((c) => [c.epic?.title, c.capabilityId, c.domain])).toEqual([
      ["Open a church's page", "a", "Churches"],
      ["Book a hall", "d", "Churches"],
    ]);
    expect(work[0]?.epic?.summary).toBe("Lacks x Gap of a");
    // Its own words when given, so it never repeats a problem other work closes.
    expect(work[1]?.epic?.summary).toBe("No hall booking.");
    expect(work[0]?.epic?.stories[0]?.acceptanceCriteria).toEqual(["It opens"]);
  });

  it("never loses a gap the answer skips", () => {
    const none = unaccounted(
      "r",
      gaps,
      {
        work: [],
        rest: [{ gap: "G1", by: "Open a church's page", why: "" }],
      },
      [{ title: "Open a church's page", text: "Open a church's page" }],
    );
    // G1 is covered; G3 is high impact, so it is work as it stands; G2 is listed on the run.
    expect(none.changes.map((c) => c.capability?.name)).toEqual(["Item x"]);
    expect(none.leftOut).toEqual([{ title: "Cap d: Gap of d", why: "Not matched to any work" }]);
  });

  it("doesn't take general work as building something that is missing whole", () => {
    const booking = gaps
      .filter((g) => g.id === "G3")
      .map((g) => ({
        ...g,
        cap: { ...g.cap, name: "Book the church auditorium" },
      }));
    const said = { work: [], rest: [{ gap: "G3", by: "Replace placeholder pages", why: "" }] };
    const pages = { title: "Replace placeholder pages", text: "Every church page shows content" };
    expect(unaccounted("r", booking, said, [pages]).changes).toHaveLength(1);
    const built = { ...pages, text: "People can book the auditorium of a church" };
    expect(unaccounted("r", booking, said, [built]).changes).toHaveLength(0);
    // The breakdown of this very gap covers it, even when the answer forgets it.
    const forgot = { work: [], rest: [] };
    const id = booking[0]?.cap.id ?? "";
    expect(unaccounted("r", booking, forgot, []).changes).toHaveLength(1);
    expect(unaccounted("r", booking, forgot, [], new Set([id])).changes).toHaveLength(0);
    // Work the list doesn't have covers nothing.
    expect(unaccounted("r", booking, said, []).changes).toHaveLength(1);
  });

  it("makes work of a goal's gap even when the answer waves it off, unless the person did", () => {
    const goal = { impact: "low" as const, line: "No similar books", goalId: "g13" };
    const domains = doc.domains.map((d) => ({
      ...d,
      capabilities: d.capabilities.map((c) => (c.id === "b" ? { ...c, gap: goal } : c)),
    }));
    const mine = knownGaps(doc, domains).filter((g) => g.cap.id === "b");
    expect(mine).toHaveLength(1);
    const said = { work: [], rest: [{ gap: mine[0]?.id ?? "", by: null, why: "Nice to have" }] };
    expect(unaccounted("r", mine, said).changes).toHaveLength(1);
    const no = unaccounted("r", mine, said, [], new Set(), new Set(["b"]));
    expect(no.changes).toHaveLength(0);
    expect(no.leftOut).toHaveLength(1);
  });
});
