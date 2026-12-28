import { StudioDoc } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { StudioExplainWork, settleAsks } from "../src/services/studio/explain";
import type { StudioService } from "../src/services/studio/studio-service";

const at = "2026-12-28T06:00:00.000Z";

function setup(reply: string | null) {
  let doc = StudioDoc.parse({
    projectId: "p",
    createdAt: at,
    updatedAt: at,
    changes: [
      {
        id: "q",
        runId: "r",
        op: "dispute",
        domain: "Members",
        title: "Who may open members?",
        positions: [{ who: "lead", says: "Staff of their own church", recommended: true }],
      },
    ],
  });
  const prompts: string[] = [];
  let work: Promise<void> = Promise.resolve();
  const studio = {
    now: () => new Date(at),
    doc: () => doc,
    view: () => ({ doc }),
    update: (_: string, f: (d: StudioDoc) => StudioDoc) => {
      doc = f(doc);
    },
    runInBackground: (_: string, _job: string, run: () => Promise<void>) => {
      work = run();
      return true;
    },
    complete: async (_: string, _job: string, _system: string, prompt: string) => {
      prompts.push(prompt);
      return reply;
    },
  } as unknown as StudioService;
  const explain = new StudioExplainWork(studio);
  return { explain, prompts, change: () => doc.changes[0], doc: () => doc, settled: () => work };
}

describe("asking what a question means", () => {
  it("answers from the options and leaves the question undecided", async () => {
    const s = setup('{"answer": "Only people from the same church."}');
    s.explain.ask("p", "q", "What does own church mean?");
    expect(() => s.explain.ask("p", "q", "And?")).toThrow(/still being answered/);
    await s.settled();
    expect(s.prompts[0]).toContain("Option (recommended): Staff of their own church");
    expect(s.change()).toMatchObject({
      status: "pending",
      asks: [{ status: "done", answer: "Only people from the same church." }],
    });
  });

  it("says so when no answer came, or the server stopped", async () => {
    const s = setup(null);
    s.explain.ask("p", "q", "Why?");
    expect(settleAsks(s.doc(), () => true).changes[0]?.asks[0]?.status).toBe("running");
    expect(settleAsks(s.doc(), () => false).changes[0]?.asks[0]?.status).toBe("failed");
    await s.settled();
    expect(s.change()?.asks[0]).toMatchObject({ status: "failed", answer: null });
  });
});
