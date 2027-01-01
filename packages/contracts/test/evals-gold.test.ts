import { describe, expect, it } from "vitest";
import {
  EvalRun,
  EvalsView,
  GoldItem,
  GoldSet,
  goldItemId,
  goldTruth,
  ImportGoldRequest,
  scoreGold,
} from "../src";

describe("ground truth contracts", () => {
  it("round-trips a set and a run's score, and reads old runs without one", () => {
    const set = GoldSet.parse({
      capabilityIds: ["cap"],
      status: "ready",
      items: [
        { id: "cap|r1", capabilityId: "cap", subject: "Rule", draft: "replaced", review: "right" },
      ],
    });
    expect(GoldSet.parse(JSON.parse(JSON.stringify(set)))).toEqual(set);
    const view = EvalsView.parse({ projectId: "p1" });
    expect(view).toMatchObject({ gold: null, goldCandidates: [] });
    const run = EvalRun.parse({ id: "r", startedAt: "2026-12-31T04:00:00.000Z", status: "done" });
    expect(run.gold).toBeNull();
  });

  it("scores only reviewed items, the person's verdict winning", () => {
    const items = [
      GoldItem.parse({
        id: "a",
        capabilityId: "c",
        subject: "A",
        draft: "matches",
        review: "right",
      }),
      GoldItem.parse({
        id: "b",
        capabilityId: "c",
        subject: "B",
        draft: "matches",
        review: "wrong",
        truth: "missing",
      }),
      GoldItem.parse({ id: "c", capabilityId: "c", subject: "C", draft: "missing" }),
    ];
    expect(items.map(goldTruth)).toEqual(["matches", "missing", null]);
    const s = scoreGold(
      items,
      new Map([
        ["a", "matches"],
        ["b", "matches"],
        ["c", "different"],
      ]),
    );
    expect(s).toMatchObject({ total: 2, right: 1 });
    expect(s.misses.map((m) => [m.id, m.truth, m.got])).toEqual([["b", "missing", "matches"]]);
  });

  it("takes imported drafts, with or without an id, and round-trips them", () => {
    const req = ImportGoldRequest.parse({
      items: [
        { capabilityId: "cap", ruleId: "BR-1", subject: "Rule", draft: "missing" },
        { id: "cap|x", capabilityId: "cap", subject: "Other", draft: null },
      ],
    });
    expect(ImportGoldRequest.parse(JSON.parse(JSON.stringify(req)))).toEqual(req);
    expect(req.items.map((i) => i.id ?? goldItemId(i))).toEqual(["cap|BR-1", "cap|x"]);
    expect(ImportGoldRequest.safeParse({ items: [] }).success).toBe(false);
  });
});
