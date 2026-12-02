import type { GithubPrDetails, Snapshot } from "@codefactory/contracts";
import { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { markMerged, useGatedMerge } from "@/lib/merge-gates";
import { snapshotKey } from "@/lib/queries";
import { renderWithClient } from "./utils";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
}));

/** A Merge button on `useGatedMerge` that shows Merged once GitHub says so. */
function Harness() {
  const { merge, merged } = useGatedMerge({ prId: "p1:7", number: 7, sha: "abc1234" });
  return merged ? (
    <span>Merged</span>
  ) : (
    <button type="button" onClick={() => merge.mutate(undefined)}>
      Merge
    </button>
  );
}

describe("a pull request merged from CodeFactory", () => {
  it("reads as merged at once in its details and its session, before the next sync", () => {
    const qc = new QueryClient();
    qc.setQueryData(["github", "pr", "p1:7"], {
      id: "p1:7",
      state: "open",
      mergedAt: null,
    } as unknown as GithubPrDetails);
    qc.setQueryData(snapshotKey, {
      sessions: [
        { id: "s1", projectId: "p1", pr: { number: 7, url: "https://x/7", state: "open" } },
        { id: "s2", projectId: "p2", pr: { number: 7, url: "https://y/7", state: "open" } },
      ],
    } as unknown as Snapshot);
    markMerged(qc, "p1:7", new Date("2026-12-03T10:00:00.000Z"));
    expect(qc.getQueryData<GithubPrDetails>(["github", "pr", "p1:7"])).toMatchObject({
      state: "merged",
      mergedAt: "2026-12-03T10:00:00.000Z",
    });
    const sessions = qc.getQueryData<Snapshot>(snapshotKey)?.sessions ?? [];
    expect(sessions.map((s) => s.pr?.state)).toEqual(["merged", "open"]);
  });

  it("hides its Merge button the moment GitHub says merged", async () => {
    const client = createMockClient();
    const wrapped = {
      ...client,
      github: { ...client.github, merge: async () => ({ merged: true, sha: "s" }) },
    } as unknown as ReturnType<typeof createMockClient>;
    renderWithClient(<Harness />, wrapped);
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Merge" })).toBeNull());
    expect(screen.getByText("Merged")).toBeTruthy();
  });
});
