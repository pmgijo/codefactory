import type { StudioChange, StudioDoc, StudioLegacyModule } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { dedupeChanges, settleDuplicates } from "../src/services/studio/change-dedupe";
import { applyChange, blankChange, splitNewCapability } from "../src/services/studio/changes";
import { ALREADY_IN_BACKLOG, dropInBacklog } from "../src/services/studio/coverage";
import { settleFacts, settleUnreviewed } from "../src/services/studio/facts";
import { parityPoints, workChange } from "../src/services/studio/parity-changes";
import { settleWork } from "../src/services/studio/parity-work";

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

describe("a new capability and the work on its gap", () => {
  const epic = {
    id: "e1",
    title: "Show conflict results",
    summary: "",
    source: { kind: "code" as const, ref: null, label: "" },
    stories: [],
    jira: null,
    review: null,
    decision: null,
  };
  const cap = {
    target: "",
    builtCheck: null,
    confirmed: null,
    newInApp: false,
    scope: null,
    id: "c9",
    name: "Run automations",
    summary: "Runs automations.",
    state: "partial" as const,
    gap: { impact: "medium" as const, line: "Nothing shows conflicts", goalId: null },
    epics: [epic],
    decision: null,
    evidence: [],
  };
  const added = change("a1", "Add capability Run automations to Automations", {
    op: "add-capability",
    domain: "Automations",
    capabilityId: "c9",
    capability: cap,
  });

  it("splits into the capability and one change per epic, with the same ids each time", () => {
    const once = splitNewCapability(added);
    expect(once.map((c) => c.op)).toEqual(["add-capability", "add-epic"]);
    expect(once[0]?.capability?.epics).toEqual([]);
    expect(splitNewCapability(added).map((c) => c.id)).toEqual(once.map((c) => c.id));
  });

  it("brings the capability onto the map when only its work is accepted", () => {
    const work = splitNewCapability(added)[1] as StudioChange;
    const map = applyChange([], work);
    const onMap = map?.[0]?.capabilities[0];
    expect(onMap?.id).toBe("c9");
    expect(onMap?.epics.map((e) => e.id)).toEqual(["e1"]);
  });
});

describe("work the backlog already holds", () => {
  it("leaves out stories already in the backlog, keeping the rest of the epic", () => {
    const story = (id: string, title: string) => ({
      id,
      title,
      summary: "",
      acceptanceCriteria: [],
      status: "proposed" as const,
      issue: null,
      handedAt: null,
      jira: null,
      factoryItemId: null,
      fromBrainstorm: false,
      kind: "story" as const,
      evidence: [],
    });
    const epic = (stories: ReturnType<typeof story>[]) => ({
      id: "e1",
      title: "Conflict results",
      summary: "",
      source: { kind: "code" as const, ref: null, label: "" },
      stories,
      jira: null,
      review: null,
      decision: null,
    });
    const doc = {
      evidence: [],
      domains: [
        {
          id: "d",
          name: "Automations",
          summary: "",
          capabilities: [
            {
              id: "c1",
              name: "Run automations",
              summary: "",
              state: "partial",
              gap: null,
              decision: null,
              evidence: [],
              epics: [epic([story("s0", "Show the conflict results after a run")])],
            },
          ],
        },
      ],
    } as unknown as StudioDoc;
    const proposed = change("x", "Add epic", {
      epic: epic([
        story("s1", "Show conflict results after a run"),
        story("s2", "Email the owner when a run fails"),
      ]),
    });
    const out = dropInBacklog(doc, [proposed]);
    expect(out.changes[0]?.epic?.stories.map((s) => s.id)).toEqual(["s2"]);
    expect(out.leftOut.map((l) => l.why)).toEqual([ALREADY_IN_BACKLOG]);
  });
});

describe("the parity check's results in Review", () => {
  const item = (
    subject: string,
    result: string,
    confidence = "high",
    ruleId: string | null = null,
  ) => ({
    id: subject,
    subject,
    kind: "rule",
    result,
    legacy: null,
    current: null,
    legacySays: "Two days' notice",
    currentSays: "One day's notice",
    confidence,
    ruleId,
  });
  it("makes bugs of differences, carry-over work of what's missing, and skips retired rules", () => {
    const doc = {
      evidence: [],
      changes: [],
      domains: [
        {
          id: "d",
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
              epics: [],
            },
          ],
        },
      ],
      parity: [
        {
          capabilityId: "c1",
          status: "done",
          startedAt: "2026-01-01T00:00:00.000Z",
          finishedAt: null,
          hash: null,
          error: null,
          items: [
            item("Notice period", "different"),
            item("Licence check", "matches"),
            item("Weekend visits", "missing"),
            item("Out of hours", "missing", "low"),
            item("Old fee", "different", "high", "BR-VAL-009"),
          ],
        },
      ],
    } as unknown as StudioDoc;
    const inventory = [
      {
        module: "valuation",
        code: "VAL",
        scannedAt: "2026-01-01T00:00:00.000Z",
        contracts: [],
        features: [
          {
            id: "f1",
            name: "Visits",
            summary: "",
            capabilityId: "c1",
            capabilityName: "",
            code: [],
            treatment: null,
            epicId: null,
            contractIds: [],
            rules: [
              {
                id: "BR-VAL-009",
                statement: "Fee",
                code: null,
                status: "retired",
                newStatement: null,
                reason: "Gone",
              },
            ],
          },
        ],
      },
    ] as unknown as StudioLegacyModule[];
    const points = parityPoints(doc, inventory, "New");
    // A matching point and a retired rule ask for nothing.
    expect(points.map((p) => p.item?.subject)).toEqual([
      "Notice period",
      "Weekend visits",
      "Out of hours",
    ]);
    const make = (answer: Parameters<typeof settleWork>[1], titles: string[] = []) => {
      const got = settleWork(points, answer, titles);
      const base = (op: StudioChange["op"], domain: string, title: string) =>
        blankChange("r", op, domain, title);
      return { ...got, out: got.work.flatMap((w) => workChange("r", base, w)) };
    };
    // Without an answer each point is work of its own; nothing is lost.
    const { out } = make(null);
    expect(out.map((c) => [c.op, c.story?.title ?? c.epic?.title])).toEqual([
      ["add-bug", "Fix: Notice period"],
      ["add-epic", "Add: Weekend visits"],
      ["add-bug", "Check: Out of hours"],
    ]);
    // Points with one cause are one piece, and a decision on it covers each of them.
    const joined = make(
      {
        work: [{ title: "Keep the notice period", points: ["P1", "P2"], value: "v", score: 5 }],
        rest: [{ point: "P3", by: "Work nobody listed", why: "" }],
      },
      ["Other work"],
    );
    expect(joined.out.map((c) => c.story?.title)).toEqual([
      "Keep the notice period",
      "Check: Out of hours",
    ]);
    const settled = { ...joined.out[0], status: "rejected" } as StudioChange;
    expect(parityPoints({ ...doc, changes: [settled] }, inventory, "New")).toHaveLength(1);
    const accepted = applyChange(doc.domains, out[0] as StudioChange);
    const story = accepted?.[0]?.capabilities[0]?.epics[0]?.stories[0];
    expect(story?.kind).toBe("bug");
  });
});

describe("what the code already does", () => {
  it("goes on the map with no review item, and a partly built gap becomes work", () => {
    const cap = (id: string, state: string, epics: unknown[] = []) => ({
      id,
      name: `Cap ${id}`,
      summary: "",
      state,
      gap:
        state === "partial"
          ? {
              impact: "high",
              line: "The code edits files (a.ts), but nothing lists servers",
              goalId: null,
            }
          : null,
      decision: null,
      evidence: ["code-1"],
      epics,
    });
    const doc = {
      evidence: [{ id: "code-1", sourceId: "code", claim: "Edits files" }],
      domains: [],
      changes: [
        change("k1", "Add capability", {
          op: "add-capability",
          domain: "Agents",
          capabilityId: "b1",
          capability: cap("b1", "built") as never,
        }),
        change("k2", "Add capability", {
          op: "add-capability",
          domain: "Agents",
          capabilityId: "p1",
          capability: cap("p1", "partial") as never,
        }),
      ],
    } as unknown as StudioDoc;
    const out = settleFacts(doc);
    expect(out.domains[0]?.capabilities.map((c) => c.id)).toEqual(["b1", "p1"]);
    expect(out.changes.map((c) => c.op)).toEqual(["add-epic"]);
    expect(out.changes[0]?.epic?.title).toBe("Nothing lists servers");
  });
});

describe("work that reached the map without an accept", () => {
  it("goes back to Review, keeping decided and brainstormed stories in place", () => {
    const s = (id: string, status: string, fromBrainstorm = false) => ({
      id,
      title: id,
      summary: "",
      acceptanceCriteria: [],
      status,
      issue: null,
      handedAt: null,
      jira: null,
      fromBrainstorm,
      evidence: [],
      kind: "story",
    });
    const doc = {
      scans: [],
      evidence: [],
      changes: [],
      domains: [
        {
          id: "d",
          name: "Valuation",
          summary: "",
          capabilities: [
            {
              id: "c1",
              name: "Site visit",
              summary: "",
              state: "missing",
              gap: null,
              decision: null,
              evidence: [],
              epics: [
                {
                  id: "e1",
                  title: "Old run",
                  summary: "",
                  source: { kind: "code", ref: null, label: "" },
                  stories: [s("p1", "proposed"), s("ok", "accepted"), s("mine", "proposed", true)],
                  jira: null,
                  review: null,
                  decision: null,
                },
                {
                  id: "e2",
                  title: "All loose",
                  summary: "",
                  source: { kind: "code", ref: null, label: "" },
                  stories: [s("p2", "proposed")],
                  jira: null,
                  review: null,
                  decision: null,
                },
              ],
            },
          ],
        },
      ],
    } as unknown as StudioDoc;
    const out = settleUnreviewed(doc);
    const epics = out.domains[0]?.capabilities[0]?.epics ?? [];
    expect(epics.map((e) => [e.id, e.stories.map((x) => x.id)])).toEqual([["e1", ["ok", "mine"]]]);
    expect(out.changes.map((c) => c.epic?.stories.map((x) => x.id))).toEqual([["p1"], ["p2"]]);
    expect(settleUnreviewed(out)).toBe(out);
  });
});
