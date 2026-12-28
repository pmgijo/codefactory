import { StudioDoc } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { studioSummary } from "../src/services/studio/summary";

const at = "2026-12-28T06:00:00.000Z";
const doc = (over: object = {}) =>
  StudioDoc.parse({ projectId: "p1", createdAt: at, updatedAt: at, ...over });
const input = { goals: 3, hasCode: () => true, legacyMapped: () => false, working: false };
const states = (d: StudioDoc) => studioSummary({ ...input, doc: d })?.steps.map((s) => s.state);

describe("a project's analysis for Home", () => {
  it("is null for a project the studio was never used on", () => {
    expect(studioSummary({ ...input, doc: doc() })).toBeNull();
  });

  it("counts what is built from the code read, before any gap analysis", () => {
    const codebase = {
      status: "done",
      startedAt: at,
      asIs: [
        {
          name: "Site",
          capabilities: [{ name: "News" }, { name: "Give", unfinished: ["No pay"] }],
        },
      ],
    };
    const d = doc({ codebase });
    expect(studioSummary({ ...input, doc: d })).toMatchObject({ built: 1, partial: 1, missing: 0 });
    expect(states(d)).toEqual(["done", "now", "todo", "todo"]);
    // A current app still being read keeps Discovery open.
    expect(states(doc({ codebase, start: "modernise" }))?.[0]).toBe("now");
  });
});
