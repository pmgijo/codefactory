import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Project, StudioDoc } from "@codefactory/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** The brainstorm before a vision, the draft made from it, and the check of its goals. */

const at = "2026-12-29T10:00:00.000Z";
const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await removeTree(d);
});

type Answer = string | null | Promise<string | null>;

function setup(answers: Record<string, () => Answer>, vision?: string) {
  const dir = mkdtempSync(join(tmpdir(), "cf-studio-vision-"));
  dirs.push(dir);
  if (vision) {
    mkdirSync(join(dir, ".codefactory"));
    writeFileSync(join(dir, ".codefactory", "VISION.md"), vision);
  }
  let saved = StudioDoc.parse({ projectId: "p1", createdAt: at, updatedAt: at });
  const prompts: { job: string; prompt: string }[] = [];
  const project = {
    id: "p1",
    kind: "local",
    path: dir,
    visionPath: ".codefactory/VISION.md",
  } as unknown as Project;
  const studio = new StudioService({
    store: {
      find: () => saved,
      save: (doc: StudioDoc) => {
        saved = StudioDoc.parse(doc);
        return saved;
      },
      recordBytes: () => 0,
      workBytes: () => 0,
      answer: () => null,
      keepAnswer: () => {},
    } as unknown as StudioStore,
    project: () => project,
    complete: async (job, _system, prompt) => {
      prompts.push({ job, prompt });
      return answers[job]?.() ?? null;
    },
    now: () => new Date(at),
    enabled: () => true,
  });
  const now = () => studio.doc("p1").vision;
  const settled = () =>
    vi.waitFor(() => expect(now().talk?.turns.some((t) => t.status === "thinking")).toBe(false));
  return { studio, now, settled, prompts };
}

const reply = (over: object = {}) =>
  JSON.stringify({ reply: "A library.", question: "Who returns books?", ...over });

describe("vision brainstorm", () => {
  it("asks, suggests once, and drafts from what the person said yes to", async () => {
    let turn = 0;
    const { studio, now, settled, prompts } = setup({
      "studio.vision-talk": () =>
        ++turn === 1
          ? reply({
              ideas: ["Students can return a book", "Fines are paid online", "Books have tags"],
              covered: ["users", "nonsense"],
            })
          : reply({
              ideas: ["students can return a book!", "Staff see totals"],
              covered: ["rules"],
            }),
      "studio.vision": () => "# Vision\n\nA library.\n\n## Goals\n- Students can return a book\n",
      "studio.vision-check": () => '{"goals": [{"id": "g1", "clear": true}]}',
    });
    studio.visionTalk.say("p1", "A library where students borrow books");
    expect(() => studio.visionTalk.say("p1", "Another thing")).toThrow(/still answering/);
    expect(() => studio.vision.draftFromTalk("p1")).toThrow(/still answering/);
    await settled();
    const [back, fines] = now().talk?.turns[0]?.ideas ?? [];
    studio.visionTalk.answer("p1", back?.id ?? "", "yes");
    studio.visionTalk.answer("p1", fines?.id ?? "", "no");
    studio.visionTalk.say("p1", "Students return them at the desk");
    await settled();
    // One already suggested isn't suggested again, and what was covered stays covered.
    expect(now().talk?.turns[1]?.ideas.map((i) => i.text)).toEqual(["Staff see totals"]);
    expect(now().talk?.covered).toEqual(["users", "rules"]);

    studio.vision.draftFromTalk("p1");
    await vi.waitFor(() => expect(now().check?.status).toBe("done"));
    expect(now().draft).toMatchObject({ from: "talk", status: "ready" });
    const asked = prompts.find((p) => p.job === "studio.vision")?.prompt ?? "";
    expect(asked).toContain("Person: A library where students borrow books");
    expect(asked).toContain("Students can return a book (the person said yes)");
    expect(asked).toContain("Fines are paid online (the person said no)");
    expect(asked).toContain("Books have tags (not answered yet)");
    // Discarding the draft keeps the conversation to go back to.
    studio.vision.discard("p1");
    expect(now().talk?.turns).toHaveLength(2);
  });

  it("tries a failed turn again without losing or repeating what was said", async () => {
    let answer: string | null = null;
    const { studio, now, settled } = setup({ "studio.vision-talk": () => answer });
    studio.visionTalk.say("p1", "A library");
    await settled();
    expect(now().talk?.turns[0]).toMatchObject({ status: "failed" });
    answer = reply();
    studio.visionTalk.say("p1", "A library");
    await settled();
    expect(now().talk?.turns.map((t) => [t.said, t.status])).toEqual([["A library", "done"]]);
  });

  it("ignores a reply that comes after starting over", async () => {
    let late: (v: string) => void = () => {};
    let turn = 0;
    const second = Promise.withResolvers<string>();
    const { studio, now, settled } = setup({
      "studio.vision-talk": () =>
        ++turn === 1
          ? new Promise<string>((r) => {
              late = r;
            })
          : second.promise,
    });
    studio.visionTalk.say("p1", "First idea");
    await vi.waitFor(() => expect(turn).toBe(1));
    studio.visionTalk.clear("p1");
    studio.visionTalk.say("p1", "Second idea");
    late(reply({ reply: "About the first" }));
    await new Promise((r) => setImmediate(r));
    expect(now().talk?.turns).toMatchObject([{ said: "Second idea", status: "thinking" }]);
    second.resolve(reply({ reply: "About the second" }));
    await settled();
    expect(now().talk?.turns).toMatchObject([{ reply: "About the second", status: "done" }]);
  });
});

describe("goal check", () => {
  const vision = "# Vision\n\n## Goals\n- Everyone stays informed\n- A student can return a book\n";

  it("says which goals are too general, by their words", async () => {
    const { studio, now } = setup(
      {
        "studio.vision-check": () =>
          JSON.stringify({
            goals: [
              { id: "g1", clear: false, why: "Of what?", better: ["A student gets an email"] },
              { id: "g2", clear: true },
              { id: "g9", clear: false },
            ],
          }),
      },
      vision,
    );
    studio.goalCheck.start("p1", vision);
    await vi.waitFor(() => expect(now().check?.status).toBe("done"));
    expect(now().check).toMatchObject({
      checked: ["Everyone stays informed", "A student can return a book"],
      vague: [
        { goal: "Everyone stays informed", why: "Of what?", better: ["A student gets an email"] },
      ],
    });
    expect(() => studio.goalCheck.start("p1", "# Vision\n")).toThrow(/no goals/);
  });
});
