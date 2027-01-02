import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareEvalRuns } from "@codefactory/contracts";
import { afterAll, describe, expect, it, vi } from "vitest";
import { type EvalCheck, EvalsService } from "../src/services/evals/evals-service";
import { removeTree } from "./support/remove-tree";

/** A run checks saved results again, keeps the person's marks, and checks last run's wrong ones again. */

const dir = mkdtempSync(join(tmpdir(), "cf-evals-"));
afterAll(() => removeTree(dir));

describe("evals", () => {
  it("runs, marks, and shows a fixed gap on the next run", async () => {
    let wrong = new Set(["placing:a", "placing:b"]);
    const asked: string[][] = [];
    const check: EvalCheck = {
      id: "placing",
      label: "Placing",
      about: "",
      sample: (_p, again) => {
        asked.push([...again].sort());
        return ["a", "b", "c"].map((k) => ({
          id: `placing:${k}`,
          subject: `Feature ${k}`,
          claim: "Placed on X",
          judge: async () => ({
            verdict: wrong.has(`placing:${k}`) ? "wrong" : "right",
            why: "Because",
          }),
        }));
      },
    };
    const skipped: EvalCheck = {
      id: "gaps",
      label: "Gaps",
      about: "",
      sample: () => "No gaps yet.",
    };
    const evals = new EvalsService({
      dir,
      checks: () => [check, skipped],
      summarise: async (_p, w) => [`${w.length} wrong`],
    });
    evals.run("p1");
    expect(() => evals.run("p1")).toThrow(/already running/);
    await vi.waitFor(() => expect(evals.view("p1").running).toBe(false));
    const first = evals.view("p1").runs[0];
    expect(first?.status).toBe("done");
    expect(first?.checks.map((c) => [c.check, c.right, c.wrong, c.skipped])).toEqual([
      ["placing", 1, 2, null],
      ["gaps", 0, 0, "No gaps yet."],
    ]);
    expect(first?.fixes).toEqual(["2 wrong"]);
    expect(first?.version).not.toBe("");

    // The person says b was right after all; it counts at once and is checked again next time.
    const marked = evals.mark("p1", {
      runId: first?.id ?? "",
      sampleId: "placing:b",
      mark: "right",
    });
    expect(marked.runs[0]?.checks[0]).toMatchObject({ right: 2, wrong: 1 });

    wrong = new Set();
    evals.run("p1");
    await vi.waitFor(() => expect(evals.view("p1").running).toBe(false));
    expect(asked[1]).toEqual(["placing:a", "placing:b"]);
    const [now, before] = evals.view("p1").runs;
    if (!now) throw new Error("no run");
    expect(now?.samples.find((s) => s.id === "placing:b")?.mark).toBe("right");
    expect(compareEvalRuns(now, before ?? null).map((g) => `${g.sample.id}:${g.state}`)).toEqual([
      "placing:a:fixed",
    ]);
  });

  it("runs only the check asked for, and keeps where the reviewer found it", async () => {
    const one = (id: string): EvalCheck => ({
      id,
      label: id,
      about: "",
      sample: () => [
        {
          id: `${id}:x`,
          subject: "X",
          claim: "Missing",
          judge: async () => ({ verdict: "wrong", why: "It's there", at: "src/x.ts:4" }),
        },
      ],
    });
    const evals = new EvalsService({ dir, checks: () => [one("tags"), one("missing")] });
    evals.run("p2", "missing");
    await vi.waitFor(() => expect(evals.view("p2").running).toBe(false));
    const run = evals.view("p2").runs[0];
    expect(run?.checks.map((c) => c.check)).toEqual(["missing"]);
    expect(run?.samples[0]?.at).toBe("src/x.ts:4");
  });
});
