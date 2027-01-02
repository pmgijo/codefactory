import { StudioDoc, type StudioView } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { discoveryActivity, gapActivity } from "../src/lib/studio-activity";

/** The sidebar's dot: what Studio is doing in the background, in plain words, or nothing. */

const at = "2026-12-29T10:00:00.000Z";
const view = (doc: Partial<StudioDoc>, legacy: Partial<StudioView["legacy"]> = {}) =>
  ({
    doc: StudioDoc.parse({ projectId: "p1", createdAt: at, updatedAt: at, ...doc }),
    legacy: { sourceId: null, modules: [], scans: [], inventory: [], ...legacy },
  }) as unknown as StudioView;

describe("Studio's activity in the sidebar", () => {
  it("says nothing when nothing is going on", () => {
    expect(discoveryActivity(view({}))).toBeNull();
    expect(gapActivity(view({}))).toBeNull();
  });

  it("counts the old app's modules while they are read", () => {
    const v = view(
      {},
      {
        modules: ["a", "b", "c"],
        scans: [
          {
            module: "c",
            status: "scanning",
            startedAt: at,
            folders: [],
            error: null,
            hash: null,
            progress: null,
          },
        ],
        inventory: [{ module: "a" }, { module: "b" }] as never,
      },
    );
    expect(discoveryActivity(v)).toEqual({
      state: "working",
      text: "Reading the old app: 2 of 3 modules read",
    });
  });

  it("shows a Synthesize run, and a failed one with its reason", () => {
    expect(
      gapActivity(
        view({
          scans: [{ id: "s", status: "running", startedAt: at, step: "Debating Fees" }] as never,
        }),
      )?.text,
    ).toBe("Synthesize: Debating Fees");
    expect(
      gapActivity(
        view({ scans: [{ id: "s", status: "failed", startedAt: at, error: "No agent" }] as never }),
      ),
    ).toEqual({ state: "failed", text: "Synthesize stopped: No agent" });
  });
});
