import {
  type StudioChange,
  type StudioDoc,
  StudioDoc as StudioDocSchema,
} from "@codefactory/contracts";
import { expect, it } from "vitest";
import { blankChange } from "../src/services/studio/changes";
import { StudioGapTitles } from "../src/services/studio/gap-titles";
import type { StudioService } from "../src/services/studio/studio-service";
import { settleRun } from "../src/services/studio/synth-settle";

/** Work named after a gap's own, long sentence: it still saves, and gets a short name. */

const at = "2026-12-29T10:00:00.000Z";

/** A studio over one record, saved the way the real one is: refused when it doesn't fit. */
function setup(answer: (prompt: string) => string | null, extra: object = {}) {
  let saved: StudioDoc = StudioDocSchema.parse({
    projectId: "p1",
    createdAt: at,
    updatedAt: at,
    domains: [{ id: "d1", name: "Visits", capabilities: [{ id: "c1", name: "Book a visit" }] }],
    scans: [{ id: "r1", status: "running", startedAt: at }],
    ...extra,
  });
  const jobs: Promise<void>[] = [];
  let asked = 0;
  const studio = {
    now: () => new Date(at),
    update: (_: string, f: (d: StudioDoc) => StudioDoc) => {
      saved = StudioDocSchema.parse(f(saved));
      return saved;
    },
    deps: { store: { answer: () => null, keepAnswer: () => {} } },
    isRunning: () => false,
    runInBackground: (_: string, __: string, work: () => Promise<void>) => {
      jobs.push(work());
      return true;
    },
    complete: async (_: string, __: string, ___: string, prompt: string) => {
      asked++;
      return answer(prompt);
    },
  } as unknown as StudioService;
  return { studio, doc: () => saved, settled: () => Promise.all(jobs), asked: () => asked };
}

it("saves a run whose work and left-out work have titles longer than a title may be", () => {
  const { studio, doc } = setup(() => null);
  const long = `Add epic ${"The form drops what was typed. ".repeat(20)}`;
  settleRun(studio, "p1", "r1", doc(), doc().domains, {
    merges: new Map(),
    conflicts: [],
    turns: () => [],
    summary: "",
    failed: 0,
    disputes: [],
    replacesAll: true,
    prebuilt: [blankChange("r1", "add-epic", "Visits", long)],
    leftOut: [{ title: long, why: long }],
  });
  const run = doc().scans[0];
  expect(run?.status).toBe("done");
  expect(run?.leftOut[0]?.title).toHaveLength(400);
  expect(doc().changes[0]?.title).toMatch(/^Add epic The form drops .+…$/);
});

const gapWork = (id: string): StudioChange => ({
  ...blankChange("built-check:", "add-epic", "Visits", `Add epic ${id} to Book a visit`),
  id: `built-check:${id}`,
  capabilityId: "c1",
  epic: StudioDocSchema.shape.domains
    .unwrap()
    .element.shape.capabilities.unwrap()
    .element.shape.epics.unwrap()
    .element.parse({ id: `gap-${id}`, title: id, stories: [{ id: `s-${id}`, title: id }] }),
});

it("names each gap's work by its number, and asks again after a failure, three times at most", async () => {
  let works = false;
  const changes = [gapWork("one"), gapWork("two")];
  const s = setup(
    (prompt) => {
      expect(prompt).not.toContain("built-check:");
      return works
        ? '{"items": [{"id": 2, "title": "Fix the second."}, {"id": "1", "title": "Fix the first"}, {"id": "9", "title": "Nothing"}]}'
        : null;
    },
    { changes },
  );
  const titles = new StudioGapTitles(s.studio);
  titles.maybeStart("p1", s.doc());
  await s.settled();
  expect(s.doc().changes[0]?.epic?.title).toBe("one");
  works = true;
  titles.maybeStart("p1", s.doc());
  await s.settled();
  expect(s.doc().changes.map((c) => c.title)).toEqual([
    "Add epic Fix the first to Book a visit",
    "Add epic Fix the second to Book a visit",
  ]);

  const failing = setup(() => null, { changes });
  const again = new StudioGapTitles(failing.studio);
  for (let i = 0; i < 5; i++) {
    again.maybeStart("p1", failing.doc());
    await failing.settled();
  }
  // Each try is one question and one more on failure.
  expect(failing.asked()).toBe(6);
});
