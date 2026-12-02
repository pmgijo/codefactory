import type { Session } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepKey, MergedCleanup, offersCleanup } from "@/components/thread/merged-cleanup";
import { createMockClient } from "@/lib/api/mock";
import { makeSession } from "@/lib/api/mock/fixtures/helpers";
import { renderWithClient } from "./utils";

const merged = (over: Partial<Session> = {}) =>
  makeSession({
    id: "s-merged",
    projectId: "p-storefront",
    role: "agent",
    status: "completed",
    provider: "claude",
    purpose: "Export",
    workKey: "test:merged",
    worktreePath: "/wt/storefront/export",
    pr: { number: 12, url: "https://github.com/a/b/pull/12", state: "merged" },
    ...over,
  });

afterEach(() => localStorage.clear());

describe("cleaning up after a merge", () => {
  it("is offered only for a merged pull request whose worktree is still there", () => {
    expect(offersCleanup(merged())).toBe(true);
    expect(offersCleanup(merged({ pr: { number: 12, url: "https://x/12", state: "open" } }))).toBe(
      false,
    );
    expect(offersCleanup(merged({ worktreeRemovedAt: "2026-12-02T10:00:00.000Z" }))).toBe(false);
    expect(offersCleanup(merged({ archivedAt: "2026-12-02T10:00:00.000Z" }))).toBe(false);
    expect(offersCleanup(merged({ worktreePath: null }))).toBe(false);
  });

  it("removes the worktree by archiving the session", async () => {
    const client = createMockClient();
    const archive = vi.spyOn(client, "archiveSession");
    renderWithClient(<MergedCleanup session={merged()} />, client, { withRouter: true });
    expect(await screen.findByText(/Pull request #12 is merged/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove worktree" }));
    await waitFor(() => expect(archive).toHaveBeenCalledWith("s-merged", expect.anything()));
  });

  it("remembers Keep it for the session", async () => {
    const { unmount } = renderWithClient(<MergedCleanup session={merged()} />, createMockClient(), {
      withRouter: true,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Keep it" }));
    expect(screen.queryByTestId("merged-cleanup")).toBeNull();
    expect(localStorage.getItem(keepKey("s-merged"))).toBe("1");
    unmount();
    renderWithClient(<MergedCleanup session={merged()} />, createMockClient(), {
      withRouter: true,
    });
    await waitFor(() => expect(screen.queryByTestId("merged-cleanup")).toBeNull());
  });
});
