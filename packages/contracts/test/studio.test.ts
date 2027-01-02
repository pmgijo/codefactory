import { describe, expect, it } from "vitest";
import {
  AddStudioSignalRequest,
  EditStudioChangeRequest,
  EventEnvelope,
  RecompareStudioParityRequest,
  ReworkStudioChangeRequest,
  ServerFeatures,
  StudioChange,
  StudioDoc,
  StudioParity,
  StudioStory,
  StudioView,
} from "../src";

const at = "2026-12-27T10:00:00.000Z";

describe("Product Studio contracts", () => {
  it("leaves Product Studio off unless the server says it's on", () => {
    expect(ServerFeatures.parse({})).toEqual({ productStudio: false });
    expect(ServerFeatures.parse({ productStudio: true })).toEqual({ productStudio: true });
  });

  it("fills an empty record and round-trips a full one", () => {
    const empty = StudioDoc.parse({ projectId: "p1", createdAt: at, updatedAt: at });
    expect(empty).toMatchObject({
      vision: { draft: null },
      sources: [],
      domains: [],
    });
    expect(empty.parityPrep).toBeNull();
    const prep = { step: "tagging" as const, done: 3, total: 386, startedAt: at };
    expect(StudioDoc.parse({ ...empty, parityPrep: prep }).parityPrep).toEqual(prep);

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
        talk: {
          turns: [
            {
              id: "t1",
              said: "Brokers should get an answer the same day.",
              status: "done",
              question: "What if it is turned down?",
              ideas: [{ id: "i1", text: "A broker can appeal", answer: "later" }],
              at,
            },
          ],
          covered: ["users"],
        },
        check: {
          status: "done",
          checked: ["Same-day decisions"],
          vague: [{ goal: "Same-day decisions", why: "Whose?", better: ["A broker gets…"] }],
          at,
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
      scans: [
        {
          id: "r1",
          status: "done",
          startedAt: at,
          users: ["Broker", "Credit assessor"],
          leftOut: [{ title: "Reword story Pick a slot", why: "Wording only" }],
          funnel: { proposed: 12, kept: 7 },
          debate: [
            {
              id: "t1",
              step: "respond",
              round: 3,
              who: "policy",
              about: "Valuation",
              status: "done",
              verdict: "concern",
              concern: "human",
              at,
            },
          ],
        },
        { id: "r0", status: "done", startedAt: at },
      ],
    });
    expect(StudioDoc.parse(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    // The users a run read are kept; a run from before they were recorded has none (null).
    expect(doc.scans.map((s) => s.users)).toEqual([["Broker", "Credit assessor"], null]);
    // A concern left for the person after the third round keeps its kind.
    expect(doc.scans[0]?.debate[0]?.concern).toBe("human");
    expect(doc.scans[0]?.leftOut[0]?.why).toBe("Wording only");
    expect(doc.scans[0]?.funnel).toEqual({ proposed: 12, kept: 7 });
    expect(doc.scans[1]?.funnel).toBeNull();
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

describe("studio signals", () => {
  const at = "2026-12-27T10:00:00.000Z";
  it("round-trips a signal and a source's clauses on the doc", () => {
    const doc = StudioDoc.parse({
      projectId: "p1",
      sources: [
        {
          id: "s1",
          kind: "read",
          title: "Credit policy",
          clauses: [{ id: "4.2.1", title: "Rental income", hash: "ab12" }],
          checkedAt: at,
          addedAt: at,
        },
      ],
      signals: [
        {
          id: "g1",
          kind: "policy",
          title: "Credit policy changed",
          sourceId: "s1",
          clauses: [{ id: "4.2.1", change: "changed", was: "75%", now: "80%" }],
          at,
        },
      ],
      createdAt: at,
      updatedAt: at,
    });
    expect(StudioDoc.parse(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(doc.signals[0]?.status).toBe("new");
    expect(AddStudioSignalRequest.safeParse({ kind: "policy", title: "x" }).success).toBe(false);
    expect(AddStudioSignalRequest.parse({ kind: "incident", title: "Timeouts" }).detail).toBe("");
  });
});

describe("studio current state", () => {
  it("round-trips the current-state map and a unit's profile", () => {
    const at = "2026-12-28T00:00:00.000Z";
    const doc = StudioDoc.parse({
      projectId: "p1",
      createdAt: at,
      updatedAt: at,
      appProfiles: [
        {
          module: "apps/valuation",
          status: "done",
          hash: "abc",
          purpose: "Orders valuations.",
          features: [{ name: "Order a valuation", at: "apps/valuation/src/order.ts:24" }],
          files: 12,
          at,
        },
      ],
      codebase: {
        status: "done",
        how: "pnpm workspace apps",
        units: 1,
        reused: 0,
        refreshed: 1,
        startedAt: at,
        finishedAt: at,
        asIs: [
          {
            name: "Valuation",
            capabilities: [{ name: "Order a valuation", units: ["apps/valuation"] }],
          },
        ],
      },
    });
    expect(StudioDoc.parse(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(doc.appProfiles[0]?.endpoints).toEqual([]);
    expect(doc.codebase?.usage.calls).toBe(0);
    expect(doc.codebase?.combiningSince).toBeNull();
  });

  it("keeps a change the person edited or asked to rework", () => {
    const change = StudioChange.parse({
      id: "x1",
      runId: "r1",
      op: "add-story",
      title: "Add story Pick a slot",
      edited: true,
      original: { title: "Add story Pick slot", after: "Pick slot" },
      rework: { note: "Make it one week ahead", status: "running", at },
    });
    expect(StudioChange.parse(JSON.parse(JSON.stringify(change)))).toEqual(change);
    expect(change.rework?.error).toBeNull();
    expect(StudioChange.parse({ id: "x2", runId: "r1", op: "add-story", title: "t" }).edited).toBe(
      false,
    );
    expect(EditStudioChangeRequest.parse({ title: " Pick a slot " })).toMatchObject({
      title: "Pick a slot",
      state: null,
      gap: null,
      accept: false,
    });
    expect(() => ReworkStudioChangeRequest.parse({ note: "  " })).toThrow();
  });
});

describe("parity with the legacy app", () => {
  it("round-trips a parity check, and defaults stories to kind story", () => {
    const parity = StudioParity.parse({
      capabilityId: "c1",
      status: "done",
      startedAt: "2026-01-01T00:00:00.000Z",
      items: [
        {
          id: "p1",
          subject: "Notice period",
          kind: "unknown-kind",
          result: "different",
          legacy: { path: "a.ts", line: 3 },
          legacySays: "Two days",
          currentSays: "One day",
        },
      ],
    });
    expect(parity.items[0]?.kind).toBe("rule");
    expect(parity.failed).toEqual([]);
    const partly = StudioParity.parse({
      ...parity,
      failed: [{ check: "contract:c9", name: "Valuation order", error: "Timed out" }],
    });
    expect(StudioParity.parse(JSON.parse(JSON.stringify(partly)))).toEqual(partly);
    expect(RecompareStudioParityRequest.parse({}).capabilityId).toBeNull();
    expect(RecompareStudioParityRequest.parse({ capabilityId: "c1" }).capabilityId).toBe("c1");
    expect(parity.items[0]?.confidence).toBe("medium");
    expect(StudioParity.parse(JSON.parse(JSON.stringify(parity)))).toEqual(parity);
    expect(StudioStory.parse({ id: "s", title: "T" }).kind).toBe("story");
    expect(
      StudioDoc.parse({
        projectId: "p",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }).parity,
    ).toEqual([]);
  });
});

describe("each long job's dial", () => {
  it("keeps today's numbers, spreads only the compare, and round-trips a setting", () => {
    const at = "2027-01-02T00:00:00.000Z";
    const doc = StudioDoc.parse({ projectId: "p", createdAt: at, updatedAt: at });
    expect(doc.dials.compare).toEqual({
      lanes: 6,
      providers: { claude: { on: true, calls: 6 }, copilot: { on: true, calls: 6 } },
    });
    expect(doc.dials.readNew).toEqual({ lanes: 3, providers: null });
    expect(doc.dials.plan).toEqual({ lanes: 3, providers: null });
    const plan = {
      lanes: 10,
      providers: { claude: { on: false, calls: 1 }, copilot: { on: true, calls: 10 } },
    };
    const set = StudioDoc.parse({ ...doc, dials: { ...doc.dials, plan } });
    expect(StudioDoc.parse(JSON.parse(JSON.stringify(set))).dials.plan).toEqual(plan);
    const bad = StudioDoc.parse({ ...doc, dials: { ...doc.dials, readOld: { lanes: 99 } } });
    expect(bad.dials.readOld).toEqual({ lanes: 3, providers: null });
  });
});
