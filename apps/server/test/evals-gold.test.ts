import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GoldItem, type GoldVerdict, ImportGoldRequest } from "@codefactory/contracts";
import { afterAll, describe, expect, it, vi } from "vitest";
import { EvalsService, GOLD_CHECK } from "../src/services/evals/evals-service";
import type { GoldPort } from "../src/services/evals/gold-store";
import { removeTree } from "./support/remove-tree";

/** A ground truth is drafted, reviewed by the person, and the compare scored against it. */

const dir = mkdtempSync(join(tmpdir(), "cf-gold-"));
afterAll(() => removeTree(dir));

const item = (rule: string, draft: GoldVerdict | null) =>
  GoldItem.parse({
    id: `cap|${rule}`,
    capabilityId: "cap",
    capability: "Cap",
    ruleId: rule,
    subject: `Rule ${rule}`,
    draft,
  });

describe("ground truth", () => {
  it("drafts, keeps reviews across a redraft, and scores with no agent asked", async () => {
    let drafts = [item("r1", "matches"), item("r2", "missing"), item("r3", null)];
    const said = new Map<string, GoldVerdict | null>([
      ["cap|r1", "matches"],
      ["cap|r2", "matches"],
      ["cap|r3", null],
    ]);
    const port: GoldPort = {
      candidates: () => [],
      draft: async (_p, _ids, progress) => {
        progress("Drafting");
        return drafts;
      },
      answers: () => said,
    };
    const evals = new EvalsService({ dir, checks: () => [], gold: port });
    evals.draftGold("p1", { capabilityIds: ["cap"] });
    expect(() => evals.draftGold("p1", { capabilityIds: ["cap"] })).toThrow(
      /already being drafted/,
    );
    await vi.waitFor(() => expect(evals.view("p1").gold?.status).toBe("ready"));
    evals.reviewGold("p1", {
      itemId: "cap|r1",
      review: "right",
      truth: null,
      truthOldAt: null,
      truthNewAt: null,
      note: "",
    });
    evals.reviewGold("p1", {
      itemId: "cap|r2",
      review: "right",
      truth: null,
      truthOldAt: null,
      truthNewAt: null,
      note: "",
    });
    evals.reviewGold("p1", {
      itemId: "cap|r3",
      review: "wrong",
      truth: "different",
      truthOldAt: "Old.java:4",
      truthNewAt: null,
      note: "Caps at 80%",
    });

    // Drafting again keeps the person's reviews of the same rules.
    drafts = [
      item("r1", "matches"),
      item("r2", "missing"),
      item("r3", "matches"),
      item("r4", "different"),
    ];
    evals.draftGold("p1", { capabilityIds: ["cap"] });
    await vi.waitFor(() => expect(evals.view("p1").gold?.status).toBe("ready"));
    const gold = evals.view("p1").gold;
    expect(gold?.items.map((i) => [i.ruleId, i.review, i.truth])).toEqual([
      ["r1", "right", null],
      ["r2", "right", null],
      ["r3", "wrong", "different"],
      ["r4", null, null],
    ]);

    evals.run("p1", GOLD_CHECK);
    await vi.waitFor(() => expect(evals.view("p1").running).toBe(false));
    const run = evals.view("p1").runs[0];
    expect(run?.checks).toEqual([]);
    expect(run?.gold).toMatchObject({ total: 3, right: 1 });
    expect(run?.gold?.confusion).toEqual(
      expect.arrayContaining([
        { truth: "missing", got: "matches", n: 1 },
        { truth: "different", got: null, n: 1 },
      ]),
    );
  });

  it("imports agent-drafted verdicts as unreviewed drafts, keeping reviews of the same rules", () => {
    const evals = new EvalsService({ dir, checks: () => [] });
    evals.importGold(
      "p2",
      ImportGoldRequest.parse({
        items: [
          { capabilityId: "cap", ruleId: "r1", subject: "Rule r1", draft: "matches" },
          { capabilityId: "cap", ruleId: "r2", subject: "Rule r2", draft: "missing" },
        ],
      }),
    );
    const first = evals.view("p2").gold;
    expect(first?.status).toBe("ready");
    expect(first?.items.map((i) => [i.id, i.draft, i.review])).toEqual([
      ["cap|r1", "matches", null],
      ["cap|r2", "missing", null],
    ]);
    evals.reviewGold("p2", {
      itemId: "cap|r1",
      review: "wrong",
      truth: "different",
      truthOldAt: null,
      truthNewAt: null,
      note: "",
    });
    evals.importGold(
      "p2",
      ImportGoldRequest.parse({
        items: [{ capabilityId: "cap", ruleId: "r1", subject: "Rule r1", draft: "replaced" }],
      }),
    );
    const again = evals.view("p2").gold?.items.find((i) => i.id === "cap|r1");
    expect(again).toMatchObject({ draft: "replaced", review: "wrong", truth: "different" });
    expect(evals.view("p2").gold?.items).toHaveLength(2);
  });
});
