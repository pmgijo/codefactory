import type { StudioView } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { andList, gapStale, lastGapRun, roughly, runAllEstimate } from "../src/lib/gap-run";

const view = (over: {
  scans?: unknown[];
  areaWork?: unknown[];
  codebase?: unknown;
  scannedAt?: string;
  visionAt?: string | null;
}) =>
  ({
    doc: {
      scans: over.scans ?? [],
      areaWork: over.areaWork ?? [],
      codebase: over.codebase ?? null,
    },
    legacy: { inventory: over.scannedAt ? [{ module: "m", scannedAt: over.scannedAt }] : [] },
    vision: { changedAt: over.visionAt ?? null },
  }) as unknown as StudioView;

const run = (finishedAt: string) => ({ status: "done", finishedAt });

describe("when gap analysis last ran", () => {
  it("takes the latest finished run, whole or by area", () => {
    expect(lastGapRun(view({}).doc)).toBeNull();
    const v = view({
      scans: [run("2026-12-29T10:00:00Z"), { status: "running", finishedAt: null }],
      areaWork: [run("2026-12-29T12:00:00Z")],
    });
    expect(lastGapRun(v.doc)).toBe("2026-12-29T12:00:00Z");
  });

  it("says what changed since: the new app, the old app or the vision", () => {
    expect(gapStale(view({ scannedAt: "2026-12-30T00:00:00Z" }))).toBeNull();
    const fresh = view({ scans: [run("2026-12-30T00:00:00Z")], scannedAt: "2026-12-29T00:00:00Z" });
    expect(gapStale(fresh)).toBeNull();
    const stale = gapStale(
      view({
        scans: [run("2026-12-29T00:00:00Z")],
        codebase: { status: "done", finishedAt: "2026-12-29T05:00:00Z" },
        scannedAt: "2026-12-29T06:00:00Z",
        visionAt: "2026-12-28T00:00:00Z",
      }),
    );
    expect(stale?.changed).toEqual(["the new app was read again", "the old app was read again"]);
    expect(andList(stale?.changed ?? [])).toBe(
      "the new app was read again and the old app was read again",
    );
  });
});

describe("how long Run all is likely to take", () => {
  const est = (doc: unknown, features = 0) =>
    runAllEstimate({
      doc: { scans: [], areaWork: [], areas: [], domains: [], ...(doc as object) },
      legacy: { inventory: [{ features: Array.from({ length: features }) }] },
    } as unknown as StudioView);

  it("goes by the areas checked so far, then the last full run, then the size", () => {
    const area = {
      status: "done",
      startedAt: "2026-12-30T00:00:00Z",
      finishedAt: "2026-12-30T00:20:00Z",
    };
    const areas = Array.from({ length: 12 }, (_, i) => ({ kind: "area", id: `a${i}` }));
    expect(est({ areaWork: [area], areas })).toBe(
      "about 4 hours, going by the areas checked so far",
    );
    const scan = {
      status: "done",
      startedAt: "2026-12-30T00:00:00Z",
      finishedAt: "2026-12-30T00:30:00Z",
    };
    expect(est({ scans: [scan] })).toBe("under an hour, going by the last full run");
    expect(est({}, 4_435)).toBe("more than a day");
    expect(roughly(90 * 60_000)).toBe("an hour or two");
  });
});
