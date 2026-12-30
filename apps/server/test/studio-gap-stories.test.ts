import { needsDraft, StudioChange, StudioDomain, undrafted } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { draftStory } from "../src/services/studio/gap-stories";

/** An accepted gap with no story gets one drafted, once, from the rule or goal it traces to. */

const domains = [
  StudioDomain.parse({
    id: "d1",
    name: "Lending",
    capabilities: [
      {
        id: "c1",
        name: "Top-up pricing",
        state: "partial",
        gap: { impact: "high", line: "No rate lock on top-ups", goalId: "g1" },
      },
      { id: "c2", name: "Built thing", state: "built" },
    ],
  }),
];
const change = (over: Record<string, unknown>) =>
  StudioChange.parse({
    id: "ch1",
    runId: "r1",
    op: "edit-capability",
    capabilityId: "c1",
    title: "Lock the rate for top-ups",
    status: "accepted",
    ...over,
  });

describe("stories for accepted gaps", () => {
  it("drafts one proposed story with criteria from the old rule and the goal, once", () => {
    const gap = change({
      parity: {
        id: "p1",
        subject: "Rate lock",
        result: "missing",
        ruleId: "BR-PRICE-004",
        legacySays: "The rate is locked for 30 days",
      },
    });
    expect(needsDraft(domains, gap)).toBe(true);
    const next = draftStory(domains, gap, [{ id: "g1", title: "Top-ups in a day" }]);
    const stories = next[0]?.capabilities[0]?.epics.flatMap((e) => e.stories) ?? [];
    expect(stories).toHaveLength(1);
    expect(stories[0]).toMatchObject({ status: "proposed", title: "Lock the rate for top-ups" });
    expect(stories[0]?.acceptanceCriteria).toEqual([
      "Verify: [BR-PRICE-004] The rate is locked for 30 days",
      "Meets the vision goal: Top-ups in a day",
      "Closes the gap: No rate lock on top-ups",
    ]);
    expect(needsDraft(next, gap)).toBe(false);
    // The map it was given stays as it was.
    expect(domains[0]?.capabilities[0]?.epics).toHaveLength(0);
  });

  it("leaves pending, built and already-broken-down gaps alone", () => {
    expect(needsDraft(domains, change({ status: "pending" }))).toBe(false);
    expect(needsDraft(domains, change({ capabilityId: "c2" }))).toBe(false);
    expect(needsDraft(domains, change({ op: "add-bug" }))).toBe(false);
    expect(
      undrafted(domains, [change({}), change({ id: "ch2", status: "rejected" })]),
    ).toHaveLength(1);
  });
});
