import { StudioDoc } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { issueBody } from "../src/services/studio/handoff";
import { planOrder } from "../src/services/studio/handoff-plan";
import { allStories } from "../src/services/studio/stories";

/** What a handed story tells the factory in a repository of many apps, and the order they go in. */

const at = "2026-12-28T10:00:00.000Z";
const profile = (module: string, dependsOn: string[] = []) => ({
  module,
  status: "done",
  dependsOn,
  at,
});
const ev = (id: string, sourceId: string, location: string, claim: string) => ({
  id,
  sourceId,
  location,
  claim,
  at,
});
const capability = (id: string, name: string, impact: "high" | "low", evidence: string[]) => ({
  id,
  name,
  state: "missing",
  gap: { impact, line: `${name} is missing` },
  evidence,
  epics: [
    {
      id: `e-${id}`,
      title: name,
      stories: [
        {
          id: `s-${id}`,
          title: `Build ${name}`,
          status: "accepted",
          acceptanceCriteria: ["It works"],
        },
      ],
    },
  ],
});

const doc = StudioDoc.parse({
  projectId: "p1",
  createdAt: at,
  updatedAt: at,
  appProfiles: [profile("apps/valuation", ["@bank/fees"]), profile("apps/fees")],
  sources: [{ id: "pol", kind: "file", title: "Credit policy", addedAt: at }],
  evidence: [
    ev("v1", "code", "apps/valuation/src/visit.ts:3", "Books a visit by phone note"),
    ev("f1", "code", "apps/fees/src/fee.ts:9", "Works out the fee"),
    ev("p1", "pol", "4.2.1", "Loans over $1m need a site visit"),
  ],
  domains: [
    {
      id: "dom.valuation",
      name: "Valuation",
      capabilities: [
        capability("visit", "Site visit booking", "high", ["v1", "p1"]),
        capability("fees", "Valuation fee", "low", ["f1"]),
      ],
    },
  ],
});

describe("Product Studio hand-off plan", () => {
  it("names the apps and sources, and hands what others build on first", () => {
    const plan = planOrder(doc, allStories(doc));
    // The fee app is what the valuation app uses, so its story goes first, high impact or not.
    expect(plan.map((p) => p.row.story.id)).toEqual(["s-fees", "s-visit"]);
    const [fees, visit] = plan;
    expect(visit?.score).toBeLessThan(fees?.score ?? 0);
    expect(visit?.where.buildsOn).toEqual(["Build Valuation fee"]);

    const body = issueBody(visit?.row as never, [], null, [], visit?.where ?? null);
    expect(body).toContain("## Where to change it\n- apps/valuation (apps/valuation/src/visit.ts)");
    expect(body).toContain("- Credit policy, 4.2.1: Loans over $1m need a site visit");
    expect(body).toContain("Builds on: Build Valuation fee. Those go first.");
    expect(body).toMatch(/Size: (small|medium|large)\./);
  });
});
