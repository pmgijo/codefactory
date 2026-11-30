import { describe, expect, it } from "vitest";
import {
  FactoryItem,
  type FactoryPlan,
  FactoryPlanRevisionRequest,
  FactoryPlanSubmission,
  factoryNeed,
  factoryNeedLabel,
  mayRevise,
  planHeld,
  storedPlan,
  validatePlanRevision,
} from "../src";
import { ts } from "./fixtures";

/** A plan revised while it is built (§10.1 Plan revisions): only what isn't built changes. */

const CRITERIA = ["A CSV downloads", "Columns match the table", "Only exporters get it"];

const part = (title: string, criteria: string[]) => ({
  title,
  summary: `${title}, built`,
  criteria,
  proof: criteria.map((criterion) => ({ criterion, how: `a test of ${criterion}` })),
});

/** Three parts, P1 approved, P2 blocked. */
function building(): FactoryPlan {
  const plan = storedPlan(
    FactoryPlanSubmission.parse({
      parts: [part("Writer", ["C2"]), part("Rights", ["C3"]), part("Download", ["C1"])],
    }),
    CRITERIA,
    ts,
  );
  const [p1, p2, p3] = plan.parts as [
    FactoryPlan["parts"][0],
    FactoryPlan["parts"][0],
    FactoryPlan["parts"][0],
  ];
  return {
    ...plan,
    phase: "building",
    current: 1,
    parts: [{ ...p1, state: "approved", approvedHead: "a1" }, { ...p2, state: "building" }, p3],
    blocked: { part: "P2", reason: "No roles table", at: ts },
  };
}

const sub = (...parts: ReturnType<typeof part>[]) => FactoryPlanSubmission.parse({ parts });

describe("validatePlanRevision", () => {
  it("accepts new parts that, with the approved ones, own every criterion", () => {
    expect(
      validatePlanRevision(
        building(),
        sub(part("Roles table", ["C3"]), part("Download", ["C1"])),
        CRITERIA,
      ),
    ).toEqual([]);
  });

  it("refuses a criterion that neither the approved nor the new parts own", () => {
    expect(validatePlanRevision(building(), sub(part("Download", ["C1"])), CRITERIA)).toEqual([
      "No part owns `C3`: it would never be built.",
    ]);
  });

  it("refuses a new part that owns nothing, names an unknown id or lacks proof, numbered after the approved parts", () => {
    const bare = {
      title: "Bare",
      summary: "x",
      criteria: ["C3", "C1"],
      proof: [{ criterion: "C3", how: "t" }],
    };
    expect(
      validatePlanRevision(
        building(),
        FactoryPlanSubmission.parse({ parts: [part("Nothing", []), part("Odd", ["C9"]), bare] }),
        CRITERIA,
      ),
    ).toEqual([
      'Part 2 ("Nothing") owns no criterion: nothing could check it.',
      'Part 3 ("Odd") names `C9`, which isn\'t a criterion.',
      'Part 4 ("Bare") gives no proof for `C1`.',
    ]);
  });

  it("refuses no new part, too many parts, and too few", () => {
    expect(validatePlanRevision(building(), sub(), CRITERIA)).toContain(
      "A revision has at least one new part.",
    );
    const eight = Array.from({ length: 8 }, (_, i) => part(`Part ${i}`, ["C1", "C3"]));
    expect(validatePlanRevision(building(), sub(...eight), CRITERIA)).toContain(
      "With the 1 approved parts the plan would have 9 parts: at most 8.",
    );
    const none = {
      ...building(),
      parts: building().parts.map((p) => ({ ...p, state: "next" as const })),
      current: 0,
    };
    expect(validatePlanRevision(none, sub(part("All", ["C1", "C2", "C3"])), CRITERIA)).toContain(
      "A plan has at least 2 parts: one part is an ordinary feature.",
    );
  });

  it("refuses when the criteria changed, and a plan that isn't being built", () => {
    expect(
      validatePlanRevision(building(), sub(part("Rest", ["C1", "C3"])), [...CRITERIA, "New"]),
    ).toEqual([expect.stringMatching(/criteria changed since the plan/)]);
    expect(
      validatePlanRevision(
        { ...building(), phase: "accept" },
        sub(part("Rest", ["C1", "C3"])),
        CRITERIA,
      ),
    ).toEqual(["Only a plan being built can be revised."]);
  });
});

describe("a blocked part", () => {
  it("holds the item, and is a need with its part named", () => {
    expect(planHeld({ stage: "building", plan: building() })).toBe(true);
    const revising = {
      ...building(),
      revising: { by: "user" as const, note: "x", requestedAt: ts, sentAt: null },
    };
    expect(planHeld({ stage: "building", plan: revising })).toBe(false);
    expect(
      factoryNeed(
        { stage: "building", failureKind: null, finishedAt: null, updatedAt: ts, attempts: 0 },
        { now: 0, ownsOpenPr: true, planBlocked: "P2" },
      ),
    ).toBe("revise_plan");
    expect(factoryNeedLabel("revise_plan", { attempts: 0, prNumber: 4, part: "P2" })).toBe(
      "Revise the plan: P2 can't be built as planned",
    );
  });

  it("round-trips the revision records, and allows two revisions", () => {
    const plan = building();
    const revised = {
      ...plan,
      revisions: [
        {
          at: ts,
          by: "auto" as const,
          reason: "No roles table",
          fromPart: "P2",
          replaced: ["Rights"],
        },
      ],
    };
    const shape = FactoryItem.shape.plan;
    expect(shape.parse(JSON.parse(JSON.stringify(revised)))?.revisions).toEqual(revised.revisions);
    expect(shape.parse({ submittedAt: ts })).toMatchObject({
      blocked: null,
      revising: null,
      revisions: [],
    });
    expect(mayRevise(revised)).toBe(true);
    expect(mayRevise({ ...revised, revisions: [...revised.revisions, ...revised.revisions] })).toBe(
      false,
    );
    expect(FactoryPlanRevisionRequest.safeParse({ note: " " }).success).toBe(false);
  });
});
