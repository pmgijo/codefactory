import {
  STUDIO_CODE_SOURCE,
  StudioCapability,
  StudioChange,
  StudioDoc,
  type StudioScan,
} from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { withoutRepeatedStories } from "../src/services/studio/story-repeats";
import type { StudioService } from "../src/services/studio/studio-service";
import { plannedApart } from "../src/services/studio/synth-breakdown";
import { breakdownBrief } from "../src/services/studio/synth-prompts";
import { buildChanges, withoutUnsure } from "../src/services/studio/synth-settle";
import { knownGaps } from "../src/services/studio/uncovered";

/** Capabilities are broken down side by side: no story may be planned in two of them. */

const epic = (id: string, title: string, stories: [string, string[]][]) =>
  StudioChange.parse({
    id,
    runId: "r",
    op: "add-epic",
    domain: "Library",
    capabilityId: id,
    title: `Add epic ${title}`,
    epic: {
      id: `e-${id}`,
      title,
      summary: "What people can do.",
      stories: stories.map(([t, acceptanceCriteria], n) => ({
        id: `${id}-${n}`,
        title: t,
        summary: `How ${t}`,
        acceptanceCriteria,
      })),
    },
  });

const run = async (
  items: { id: string; by: string; left?: string; own?: string; same?: boolean }[],
  changes: StudioChange[],
) => {
  const prompts: string[] = [];
  const studio = {
    complete: async (_p: string, _job: string, _s: string, prompt: string) => {
      prompts.push(prompt);
      return JSON.stringify({ items: items.map((i) => ({ same: true, ...i })) });
    },
  } as unknown as StudioService;
  return { ...(await withoutRepeatedStories(studio, "p", changes, () => {})), prompts };
};
const titles = (changes: StudioChange[]) =>
  changes.map((c) => c.epic?.stories.map((s) => s.title) ?? []);

describe("a story planned in two epics", () => {
  const approve = epic("approve", "Let librarians approve accounts", [
    ["Block borrowing until approved", ["No loan is made", "The refusal is logged for review"]],
    ["Approve an account", ["It becomes approved"]],
  ]);
  const borrow = epic("borrow", "Let only approved students borrow", [
    ["Check approval on the server", ["No loan is made"]],
  ]);

  it("stays once, with the checks of both, and its old epic says what it waits for", async () => {
    const got = await run([{ id: "E1.1", by: "E2.1", left: "The review log" }], [approve, borrow]);
    expect(titles(got.changes)).toEqual([["Approve an account"], ["Check approval on the server"]]);
    expect(got.changes[1]?.epic?.stories[0]?.acceptanceCriteria).toEqual([
      "No loan is made",
      "The refusal is logged for review",
    ]);
    expect(got.changes[0]?.epic?.stories[0]?.summary).toContain(
      'Build after "Check approval on the server", planned in "Let only approved students borrow".',
    );
    expect(got.changes[1]?.epic?.stories[0]?.summary).toContain("Also covers: The review log.");
    expect(got.changes[0]?.after).not.toContain("Block borrowing");
    expect(got.leftOut).toEqual([
      {
        title: "Block borrowing until approved",
        why: 'Already part of "Check approval on the server"',
      },
    ]);
  });

  it("isn't confused by another epic's story with the same id", async () => {
    const same = (c: StudioChange) => {
      const copy = structuredClone(c);
      if (copy.epic?.stories[0]) copy.epic.stories[0].id = "s1";
      return copy;
    };
    const got = await run([{ id: "E1.1", by: "E2.1" }], [same(approve), same(borrow)]);
    expect(titles(got.changes)).toEqual([["Approve an account"], ["Check approval on the server"]]);
  });

  it("takes its epic with it when nothing else is in it", async () => {
    const got = await run([{ id: "E2.1", by: "E1.1" }], [approve, borrow]);
    expect(got.changes.map((c) => c.id)).toEqual(["approve"]);
  });

  it("never loses both of a pair, a chain, a story of the same epic or an unknown one", async () => {
    const third = epic("third", "Third", [["Refuse the loan", []]]);
    const pairs = [
      { id: "E1.1", by: "E2.1" },
      { id: "E2.1", by: "E1.1" },
      { id: "E2.1", by: "E3.1" },
      { id: "E1.2", by: "E1.1" },
      { id: "E3.1", by: "E9.1" },
    ];
    expect(titles((await run(pairs, [approve, borrow, third])).changes)).toEqual([
      ["Approve an account"],
      ["Check approval on the server"],
      ["Refuse the loan"],
    ]);
  });

  it("stays in both when they only meet", async () => {
    const got = await run([{ id: "E1.1", by: "E2.1", same: false }], [approve, borrow]);
    expect(got.changes).toEqual([approve, borrow]);
  });

  it("stays when it has a button or page of its own", async () => {
    const own = "Mark returned button for librarians";
    const got = await run([{ id: "E1.1", by: "E2.1", own }], [approve, borrow]);
    expect(got.changes).toEqual([approve, borrow]);
  });

  it("asks nothing when only one piece of work is proposed", async () => {
    const got = await run([], [approve]);
    expect(got.prompts).toEqual([]);
    expect(got.changes).toEqual([approve]);
  });
});

const AT = "2026-12-01T10:00:00.000Z";
const cap = (id: string, more: object = {}) =>
  StudioCapability.parse({
    id,
    name: `Cap ${id}`,
    state: "partial",
    gap: { impact: "high", line: `Gap of ${id}`, goalId: "g1" },
    evidence: ["ev"],
    ...more,
  });
const mapOf = (...capabilities: StudioCapability[]) =>
  StudioDoc.parse({
    projectId: "p",
    createdAt: AT,
    updatedAt: AT,
    domains: [{ id: "d", name: "Library", capabilities }],
    evidence: [
      { id: "ev", sourceId: STUDIO_CODE_SOURCE, location: "a.ts:1", claim: "Does it", at: AT },
    ],
  });
const checkpoint = (doc: StudioDoc, unsure: string[]) =>
  ({ proposed: doc.domains, unsure }) as unknown as NonNullable<StudioScan["checkpoint"]>;

describe("what the other breakdowns are planning", () => {
  it("is in the brief: confirmed gaps only, never its own", () => {
    const doc = mapOf(cap("a"), cap("b"), cap("c"), cap("d", { state: "built", gap: null }));
    const apart = plannedApart(checkpoint(doc, ["c"]), "a");
    expect(apart.map((c) => c.id)).toEqual(["b"]);
    const brief = breakdownBrief(doc, "Library", cap("a"), null, [], apart);
    expect(brief).toContain("## Planned separately");
    expect(brief).toContain("- Cap b: Gap of b");
    expect(breakdownBrief(doc, "Library", cap("a"), null)).not.toContain("Planned separately");
  });
});

describe("a gap the code check couldn't confirm", () => {
  const ctx = {
    merges: new Map(),
    conflicts: [],
    turns: () => [],
    summary: "",
    failed: 0,
    disputes: [],
  };
  const workAfter = (doc: StudioDoc) => {
    const { proposed, unconfirmed, unsure } = withoutUnsure(doc, checkpoint(doc, ["a"]));
    const left = proposed.map((d) => ({
      ...d,
      capabilities: d.capabilities.filter((c) => !unsure.has(c.id)),
    }));
    return {
      kept: proposed.flatMap((d) => d.capabilities.map((c) => c.id)),
      changes: buildChanges(doc, proposed, "r", ctx),
      gaps: knownGaps(doc, left).map((g) => g.cap.id),
      unconfirmed: unconfirmed.map((u) => u.title),
    };
  };

  it("stays on the map and is listed, but isn't proposed as work", () => {
    expect(workAfter(mapOf(cap("a"), cap("b")))).toEqual({
      kept: ["a", "b"],
      changes: [],
      gaps: ["b"],
      unconfirmed: ["Cap a: Gap of a"],
    });
  });

  it("is still work when the person said it isn't built", () => {
    const got = workAfter(mapOf(cap("a", { confirmed: "no" }), cap("b")));
    expect(got.gaps).toEqual(["a", "b"]);
    expect(got.unconfirmed).toEqual([]);
  });
});
