import { StudioChange, StudioDoc, type StudioStoryProgress } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { applyChange } from "../src/services/studio/apply-change";
import { gapWork } from "../src/services/studio/facts";
import { looseEnds } from "../src/services/studio/loose-ends";
import { openStories, withoutPlanned } from "../src/services/studio/planned-already";
import type { StudioService } from "../src/services/studio/studio-service";
import { knownGaps } from "../src/services/studio/uncovered";

/** New work against the backlog, and the problems a gap's work leaves out. */

const AT = "2026-12-29T10:00:00.000Z";
const story = (id: string, title: string, status = "handed") => ({ id, title, status });
const doc = StudioDoc.parse({
  projectId: "p",
  createdAt: AT,
  updatedAt: AT,
  domains: [
    {
      id: "d",
      name: "Office",
      capabilities: [
        {
          id: "c1",
          name: "Approve pastors",
          state: "partial",
          gap: {
            impact: "high",
            line: "The form has no minister ID, and approving never sets a password; the code shown doesn't confirm the email.",
          },
          epics: [
            {
              id: "e1",
              title: "Publishing",
              stories: [
                story("s1", "Let staff unpublish events"),
                story("s2", "Save the hub"),
                story("s3", "Send messages", "rejected"),
              ],
            },
          ],
        },
      ],
    },
  ],
});
const studioSaying = (answer: object | null) => {
  const prompts: string[] = [];
  const studio = {
    complete: async (_p: string, _job: string, _s: string, prompt: string) => {
      prompts.push(prompt);
      return answer && JSON.stringify(answer);
    },
  } as unknown as StudioService;
  return { studio, prompts };
};
const epic = (id: string, titles: string[]) =>
  StudioChange.parse({
    id,
    runId: "r",
    op: "add-epic",
    domain: "Office",
    capabilityId: "c1",
    title: `Add epic ${id}`,
    epic: {
      id: `e-${id}`,
      title: id,
      stories: titles.map((t, n) => story(`n${n}`, t, "proposed")),
    },
  });

describe("work the backlog plans in other words", () => {
  const merged = { s2: { stage: "merged" } } as unknown as Record<string, StudioStoryProgress>;

  it("compares only with stories still to be built", () => {
    expect(openStories(doc, merged).map((s) => s.id)).toEqual(["s1"]);
    expect(openStories(doc, {}).map((s) => s.id)).toEqual(["s1", "s2"]);
  });

  it("goes when nothing is left, and says what it waits for when something is", async () => {
    const { studio } = studioSaying({
      items: [
        { id: "P1", by: "B1", left: null },
        { id: "P2", by: "B1", left: "Gallery albums." },
        { id: "P3", by: null },
        { id: "P4", by: "B9" },
      ],
    });
    const changes = [
      epic("events", ["Take an event off the site"]),
      epic("albums", ["Unpublish albums", "Order albums", "Name albums"]),
    ];
    const got = await withoutPlanned(studio, "p", openStories(doc, merged), changes, () => {});
    expect(got.changes.map((c) => c.id)).toEqual(["albums"]);
    expect(got.changes[0]?.epic?.stories).toHaveLength(3);
    expect(got.changes[0]?.epic?.stories[0]?.summary).toBe(
      'Build after "Let staff unpublish events", already planned. This adds: Gallery albums.',
    );
    expect(got.leftOut).toEqual([
      {
        title: "Take an event off the site",
        why: 'Already in the backlog: "Let staff unpublish events"',
      },
    ]);
  });

  it("stays when the check fails", async () => {
    const changes = [epic("events", ["Take an event off the site"])];
    const got = await withoutPlanned(
      studioSaying(null).studio,
      "p",
      openStories(doc, {}),
      changes,
      () => {},
    );
    expect(got).toEqual({ changes, leftOut: [] });
  });
});

describe("the problems a gap's work leaves out", () => {
  it("become work of their own, only when the gap names them", async () => {
    const item = (words: string, title: string) => ({ gap: "G1", words, title, line: title });
    const { studio, prompts } = studioSaying({
      items: [
        item("approving never sets a password", "Give approved pastors a password"),
        item("Pastors can't be deleted", "Delete pastors"),
        item("", "Something else"),
      ],
    });
    const works = [{ title: "Minister ID", text: "Add the minister ID to the form" }];
    const got = await looseEnds(studio, "p", "r", knownGaps(doc, doc.domains), works, () => {});
    expect(got.map((c) => c.epic?.title)).toEqual(["Give approved pastors a password"]);
    expect(got[0]).toMatchObject({ capabilityId: "c1", status: "pending" });
    expect(prompts[0]).toContain("Add the minister ID to the form");
  });

  it("can be accepted beside other work on the same gap", () => {
    const cap = doc.domains[0]?.capabilities[0];
    if (!cap) throw new Error("no capability");
    let map = doc.domains;
    for (const id of ["one", "two"]) {
      const work = gapWork("r", id, "Office", cap);
      map = (work && applyChange(map, work)) ?? [];
    }
    // The epic it had, and both new ones.
    expect(map[0]?.capabilities[0]?.epics).toHaveLength(3);
  });
});
