import type { MergePrRequest } from "@codefactory/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrDetailsView } from "@/components/github/pr-details";
import { ApiRequestError } from "@/lib/api/http";
import { createMockClient } from "@/lib/api/mock";
import { useGatedMerge } from "@/lib/merge-gates";
import { InboxPage } from "@/routes/inbox";
import { renderWithClient } from "./utils";

/**
 * A person's merge while the gates are red or haven't finished (§9): the server's 409 opens the
 * "Merge anyway" dialog with what stands in the way, and the reason goes back as
 * `allowRedGates`. Shared by the pull request panel and the inbox's Merge.
 */

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));

afterEach(() => vi.clearAllMocks());

const REFUSED = {
  red: new ApiRequestError(
    409,
    "gates_red",
    "The pull request's gates are red. Tests failed (exit 1). Merge anyway only with a reason, which is recorded.",
  ),
  unfinished: new ApiRequestError(
    409,
    "gates_unfinished",
    "The pull request's gates haven't finished. Running Tests Merge anyway only with a reason, which is recorded.",
  ),
};

/** A merge button on `useGatedMerge`, over a client whose merge answers as the test scripts. */
function Harness({ onMerged }: { onMerged?: () => void }) {
  const { merge, dialog } = useGatedMerge({ prId: "p1:7", number: 7, sha: "abc1234", onMerged });
  return (
    <>
      <button type="button" onClick={() => merge.mutate(undefined)}>
        Merge
      </button>
      {dialog}
    </>
  );
}

function clientWith(merge: (req: Partial<MergePrRequest>) => Promise<unknown>) {
  const client = createMockClient();
  const calls: Array<Partial<MergePrRequest>> = [];
  const wrapped = {
    ...client,
    github: {
      ...client.github,
      merge: async (_id: string, req: Partial<MergePrRequest> = {}) => {
        calls.push(req);
        return merge(req);
      },
    },
  } as unknown as ReturnType<typeof createMockClient>;
  return { client: wrapped, calls };
}

const reasonBox = () => screen.getByLabelText("Why merge anyway?");

describe("the pull request panel's Squash and merge", () => {
  it("opens Merge anyway when the gates are red, naming the commit it checked", async () => {
    const { client, calls } = clientWith(async (req) => {
      if (!req.allowRedGates) throw REFUSED.red;
      return { merged: true, sha: "s" };
    });
    renderWithClient(<PrDetailsView prId="p-storefront:58" />, client, { withRouter: true });
    fireEvent.click(await screen.findByRole("button", { name: /Squash and merge/ }));
    expect((await screen.findByTestId("merge-anyway-dialog")).textContent).toContain(
      "Gates are red",
    );
    fireEvent.change(reasonBox(), { target: { value: "Known flake" } });
    fireEvent.click(screen.getByTestId("merge-anyway"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Merged #58"));
    expect(calls).toHaveLength(2);
    expect(calls[0]?.method).toBe("squash");
    expect(calls[1]?.allowRedGates).toEqual({ reason: "Known flake" });
    // Both name the same head, so what was checked is what merges.
    expect(calls[1]?.sha).toBe(calls[0]?.sha);
  });
});

describe("the inbox's Merge goes through the same check", () => {
  it("opens Merge anyway for a pull request's item, and sends the reason with no sha", async () => {
    const { client, calls } = clientWith(async (req) => {
      if (!req.allowRedGates) throw REFUSED.red;
      return { merged: true, sha: "s" };
    });
    renderWithClient(<InboxPage />, client, { withRouter: true });
    const entry = await waitFor(() => {
      const el = document.getElementById("inbox-item-ib-pr");
      if (!el) throw new Error("no entry");
      return el;
    });
    fireEvent.click(within(entry).getByRole("button", { name: "Merge" }));
    expect((await screen.findByTestId("merge-anyway-dialog")).textContent).toContain(
      "Gates are red",
    );
    fireEvent.change(reasonBox(), { target: { value: "Reviewed by hand" } });
    fireEvent.click(screen.getByTestId("merge-anyway"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Merged #58"));
    // The inbox merge names no head: the server checks the one it has.
    expect(calls).toEqual([
      { method: "squash" },
      { method: "squash", allowRedGates: { reason: "Reviewed by hand" } },
    ]);
  });
});

describe("merging while the gates are red or unfinished", () => {
  it("merges with no dialog when nothing is in the way", async () => {
    const onMerged = vi.fn();
    const { client, calls } = clientWith(async () => ({ merged: true, sha: "s" }));
    renderWithClient(<Harness onMerged={onMerged} />, client);
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    await waitFor(() => expect(onMerged).toHaveBeenCalled());
    expect(calls).toEqual([{ method: "squash", sha: "abc1234" }]);
    expect(screen.queryByTestId("merge-anyway-dialog")).toBeNull();
    expect(toast.success).toHaveBeenCalledWith("Merged #7");
  });

  it("opens Merge anyway for red gates, says what is red, and sends the reason", async () => {
    const { client, calls } = clientWith(async (req) => {
      if (!req.allowRedGates) throw REFUSED.red;
      return { merged: true, sha: "s" };
    });
    renderWithClient(<Harness />, client);
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    const dialog = await screen.findByTestId("merge-anyway-dialog");
    expect(dialog.textContent).toContain("Gates are red");
    expect(screen.getByTestId("merge-refusal").textContent).toContain("Tests failed (exit 1)");
    // No error toast: the refusal is the question, not a failure.
    expect(toast.error).not.toHaveBeenCalled();
    // A reason is needed before it can go through.
    const go = screen.getByTestId("merge-anyway");
    expect(go).toHaveProperty("disabled", true);
    fireEvent.change(reasonBox(), { target: { value: "  Fixed in the next pull request  " } });
    expect(go).toHaveProperty("disabled", false);
    fireEvent.click(go);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Merged #7"));
    expect(calls[1]).toEqual({
      method: "squash",
      sha: "abc1234",
      allowRedGates: { reason: "Fixed in the next pull request" },
    });
    await waitFor(() => expect(screen.queryByTestId("merge-anyway-dialog")).toBeNull());
  });

  it("labels unfinished gates as such, on the same path with a reason", async () => {
    const { client, calls } = clientWith(async (req) => {
      if (!req.allowRedGates) throw REFUSED.unfinished;
      return { merged: true, sha: "s" };
    });
    renderWithClient(<Harness />, client);
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    const dialog = await screen.findByTestId("merge-anyway-dialog");
    expect(dialog.textContent).toContain("Gates haven't finished");
    expect(dialog.textContent).not.toContain("Gates are red");
    fireEvent.change(reasonBox(), { target: { value: "Urgent" } });
    fireEvent.click(screen.getByTestId("merge-anyway"));
    await waitFor(() => expect(calls[1]?.allowRedGates).toEqual({ reason: "Urgent" }));
  });

  it("cancels without merging", async () => {
    const { client, calls } = clientWith(async () => {
      throw REFUSED.red;
    });
    renderWithClient(<Harness />, client);
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    await screen.findByTestId("merge-anyway-dialog");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByTestId("merge-anyway-dialog")).toBeNull());
    expect(calls).toHaveLength(1);
  });

  it("keeps any other refusal as an error toast, with no dialog", async () => {
    const { client } = clientWith(async () => {
      throw new ApiRequestError(409, "stale_head", "The pull request's head moved");
    });
    renderWithClient(<Harness />, client);
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Couldn't merge", {
        description: "The pull request's head moved",
      }),
    );
    expect(screen.queryByTestId("merge-anyway-dialog")).toBeNull();
  });
});
