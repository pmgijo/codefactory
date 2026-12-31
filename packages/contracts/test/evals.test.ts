import { describe, expect, it } from "vitest";
import {
  accuracyOf,
  compareEvalRuns,
  countSamples,
  EvalRun,
  EvalsView,
  gapCode,
  RunEvalsRequest,
} from "../src/evals";

const sample = (
  id: string,
  verdict: "right" | "wrong" | "unsure",
  mark: "right" | "wrong" | null = null,
) => ({
  id,
  check: "placing",
  subject: id,
  verdict,
  mark,
});

const run = (samples: ReturnType<typeof sample>[]) =>
  EvalRun.parse({ id: "r", startedAt: "2026-12-31T00:00:00.000Z", status: "done", samples });

describe("evals", () => {
  it("round-trips a view, filling what older saves left out", () => {
    const view = EvalsView.parse({ projectId: "p", runs: [run([sample("a", "wrong")])] });
    expect(EvalsView.parse(JSON.parse(JSON.stringify(view)))).toEqual(view);
    expect(view.runs[0]?.samples[0]).toMatchObject({
      claim: "",
      why: "",
      mark: null,
      at: null,
      group: null,
      partly: false,
      cause: null,
    });
    const audited = EvalsView.parse({
      projectId: "p",
      runs: [
        run([
          { ...sample("b", "wrong"), cause: "narrow-search", partly: true, group: "Save" } as never,
        ]),
      ],
    });
    expect(EvalsView.parse(JSON.parse(JSON.stringify(audited)))).toEqual(audited);
    expect(RunEvalsRequest.parse({}).check).toBeNull();
    expect(RunEvalsRequest.parse({ check: "missing" }).check).toBe("missing");
    expect(view.runs[0]?.commit).toBeNull();
  });

  it("counts with the person's marks winning, and accuracy leaves unsure out", () => {
    const n = countSamples(
      run([sample("a", "wrong", "right"), sample("b", "wrong"), sample("c", "unsure")]).samples,
    );
    expect(n).toEqual({ right: 1, wrong: 1, unsure: 1 });
    // Too few judged to mean anything yet.
    expect(accuracyOf(n)).toBeNull();
    expect(accuracyOf({ right: 4, wrong: 1 })).toBe(0.8);
    expect(accuracyOf({ right: 0, wrong: 0 })).toBeNull();
  });

  it("tells each gap fixed, still there or new against the run before", () => {
    const before = run([sample("a", "wrong"), sample("b", "wrong"), sample("c", "right")]);
    const now = run([sample("a", "right"), sample("b", "wrong"), sample("c", "wrong")]);
    expect(compareEvalRuns(now, before).map((g) => `${g.sample.id}:${g.state}`)).toEqual([
      "c:new",
      "b:still",
      "a:fixed",
    ]);
    expect(compareEvalRuns(now, null).map((g) => g.state)).toEqual(["new", "new"]);
  });

  it("gives a gap the same short code every run", () => {
    expect(gapCode(sample("placing:f1", "wrong"))).toBe(gapCode(sample("placing:f1", "right")));
    expect(gapCode(sample("placing:f1", "wrong"))).toMatch(/^PLA-[0-9A-Z]{4}$/);
  });
});
