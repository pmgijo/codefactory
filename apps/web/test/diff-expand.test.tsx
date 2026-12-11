import type { DiffFile, DiffResult, Session, Snapshot } from "@codefactory/contracts";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DiffPanel } from "@/components/workbench/diff-panel";
import { createMockClient } from "@/lib/api/mock";
import { drawsLarge, freshExpansion, isFileOpen, setAllOpen, setFileOpen } from "@/lib/diff-expand";
import { renderWithClient } from "./utils";

const plain = { single: false, annotated: false };

describe("diff expansion", () => {
  it("starts collapsed, except a lone file or one with comments", () => {
    const e = freshExpansion("k");
    expect(isFileOpen(e, "a", plain)).toBe(false);
    expect(isFileOpen(e, "a", { single: true, annotated: false })).toBe(true);
    expect(isFileOpen(e, "a", { single: false, annotated: true })).toBe(true);
  });

  it("expand all opens every file; a file's own choice wins until the next expand all", () => {
    let e = setAllOpen(freshExpansion("k"), true);
    expect(isFileOpen(e, "a", plain)).toBe(true);
    e = setFileOpen(e, "a", false);
    expect(isFileOpen(e, "a", plain)).toBe(false);
    expect(isFileOpen(e, "b", plain)).toBe(true);
    e = setAllOpen(e, false);
    expect(isFileOpen(e, "a", { single: false, annotated: true })).toBe(false);
  });

  it("draws a large file only when opened by itself or carrying comments", () => {
    let e = setAllOpen(freshExpansion("k"), true);
    expect(drawsLarge(e, "big", plain)).toBe(false);
    expect(drawsLarge(e, "big", { single: false, annotated: true })).toBe(true);
    e = setFileOpen(e, "big", true);
    expect(drawsLarge(e, "big", plain)).toBe(true);
  });
});

const sid = "s-expand";
const file = (path: string, change: DiffFile["change"] = "modify"): DiffFile => ({
  path,
  change,
  additions: 1,
  deletions: 0,
  patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,2 @@\n line\n+added\n`,
});

function renderPanel(files: DiffFile[]) {
  const session = { id: sid, role: "agent", status: "idle", title: "Expand" } as Session;
  const client = {
    ...createMockClient(),
    getSnapshot: async () => ({ sessions: [session], projects: [] }) as unknown as Snapshot,
    gitStatus: async () => ({ branch: "b", baseBranch: "main", ahead: 0, behind: 0, files: [] }),
    getDiff: async (_id: string, scope: DiffResult["scope"]): Promise<DiffResult> => ({
      scope,
      files,
      turns: [],
    }),
  };
  return renderWithClient(<DiffPanel sessionId={sid} />, client);
}

const drawnDiffs = () => document.querySelectorAll("diffs-container").length;

describe("Changes tab", () => {
  it("lists several files collapsed, and expands one or all of them", async () => {
    const user = userEvent.setup();
    renderPanel([file("src/a.ts"), file("src/b.ts", "add")]);
    const row = await screen.findByRole("button", { name: "Show the diff of src/a.ts" });
    expect(screen.getByRole("button", { name: "Show the diff of src/b.ts" }).textContent).toContain(
      "added",
    );
    expect(drawnDiffs()).toBe(0);

    await user.click(row);
    await waitFor(() => expect(drawnDiffs()).toBe(1));
    await user.click(screen.getByRole("button", { name: "Collapse src/a.ts" }));
    await waitFor(() => expect(drawnDiffs()).toBe(0));

    await user.click(screen.getByRole("button", { name: "Expand all files" }));
    await waitFor(() => expect(drawnDiffs()).toBe(2));
    await user.click(screen.getByRole("button", { name: "Collapse all files" }));
    await waitFor(() => expect(drawnDiffs()).toBe(0));
  });

  it("shows a lone file's diff straight away, with no expand all", async () => {
    renderPanel([file("src/only.ts")]);
    await waitFor(() => expect(drawnDiffs()).toBe(1));
    expect(screen.queryByRole("button", { name: "Expand all files" })).toBeNull();
  });
});
