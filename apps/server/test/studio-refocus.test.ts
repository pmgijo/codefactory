import { StudioChange, StudioDoc } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { StudioReviewWork } from "../src/services/studio/review";
import type { StudioService } from "../src/services/studio/studio-service";
import { isConflict, stillWaiting } from "../src/services/studio/synth-settle";

const change = (id: string, op: string, capabilityId: string | null, title = id) =>
  StudioChange.parse({ id, runId: "r", op, domain: "Members", capabilityId, title });
const ids = (list: StudioChange[]) => list.map((c) => c.id);

describe("looking at one area again", () => {
  const waiting = [
    change("old gap", "add-epic", "directory"),
    change("old question", "dispute", "directory"),
    change("other gap", "add-epic", "donations"),
    change("other question", "dispute", "donations"),
  ];

  it("replaces what waited on a capability with its new work, however worded", () => {
    const fresh = [change("new gap", "add-epic", "directory")];
    expect(ids(stillWaiting(waiting, fresh))).toEqual(["other gap", "other question"]);
  });

  it("keeps what a customer signal brought", () => {
    const signal = { ...change("asked for", "add-epic", "directory"), runId: "signal:s1" };
    expect(stillWaiting(waiting, [], new Set(), new Set(waiting.map((c) => c.runId)))).toEqual([]);
    expect(stillWaiting([signal], [change("new gap", "add-epic", "directory")])).toHaveLength(1);
  });

  it("takes no gap away when the run brings only a question, or nothing", () => {
    expect(stillWaiting(waiting, [change("new question", "dispute", "directory")])).toHaveLength(4);
    expect(stillWaiting(waiting, [])).toHaveLength(4);
  });
});

const at = "2026-12-28T06:00:00.000Z";
const docOf = (over: object) =>
  StudioDoc.parse({ projectId: "p", createdAt: at, updatedAt: at, ...over });

describe("a question for the person", () => {
  it("records the option they chose when one specialist offered two", () => {
    const positions = [
      { who: "lead", says: "Only church admins" },
      { who: "lead", says: "Office admins too" },
    ];
    let doc = docOf({ changes: [{ ...change("q", "dispute", "settings"), positions }] });
    const studio = {
      doc: () => doc,
      view: () => ({ doc }),
      update: (_: string, f: (d: StudioDoc) => StudioDoc) => {
        doc = f(doc);
      },
    } as unknown as StudioService;
    const review = new StudioReviewWork(studio);
    const decide = (pick: string) => review.decide("p", { ids: ["q"], decision: "accept", pick });
    expect(() => decide("lead")).toThrow(/no longer one of the answers/);
    decide("Office admins too");
    expect(doc.changes[0]?.resolution).toMatch(/Office admins too$/);
  });

  it("is a conflict only between two sources, not a source and the code", () => {
    const evidence = [
      { id: "a", sourceId: "s1", kind: "requirement", claim: "Staff open every member", at },
      { id: "b", sourceId: "s2", kind: "requirement", claim: "Staff open approved members", at },
      { id: "c", sourceId: "code", kind: "code", claim: "Not finished in directory", at },
    ];
    const between = (...ids: string[]) =>
      isConflict(docOf({ evidence }), {
        capabilityId: null,
        title: "Who staff can open",
        sides: ids.map((evidenceId) => ({ evidenceId, says: evidenceId })),
      });
    expect(between("a", "b")).toBe(true);
    expect(between("a", "c")).toBe(false);
  });
});
