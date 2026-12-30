import type { StudioView } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { andList, gapStale, lastGapRun } from "../src/lib/gap-run";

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
