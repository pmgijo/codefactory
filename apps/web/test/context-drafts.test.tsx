import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { ContextPage } from "@/routes/context";
import { renderWithClient } from "./utils";

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));

/** Reviewing what an import proposed (§12.7): drafts sit above the library until decided. */

const NEW = "regulatory/responsible-lending/serviceability";
const UPDATE = "security/pii-handling";

describe("context drafts", () => {
  it("lists drafts to review apart from the library, marking updates", async () => {
    renderWithClient(<ContextPage projectId="p-storefront" slug={null} />, createMockClient(), {
      withRouter: true,
    });
    const rows = await screen.findAllByTestId("context-draft-row");
    expect(rows.map((r) => r.textContent)).toEqual([
      `Serviceability standards${NEW}`,
      // Its import's check failed twice: the row says so before it is opened.
      `PII handlingcheck failedupdate${UPDATE}`,
    ]);
    expect(screen.getByTestId("context-to-review").textContent).toContain("2 to review");
    // The library itself is unchanged: three documents, none of them the new draft.
    expect(screen.getAllByTestId("context-doc-row")).toHaveLength(3);
    // Adding and importing are pages of their own, so these are links.
    expect(screen.getByRole("link", { name: /Import from site/ }).getAttribute("href")).toContain(
      "/context/import",
    );
    expect(screen.getByRole("link", { name: /Add document/ }).getAttribute("href")).toContain(
      "/context/add",
    );
  });

  it("approves a draft into the library and rejects another", async () => {
    const client = createMockClient();
    const { unmount } = renderWithClient(
      <ContextPage projectId="p-storefront" slug={null} draftSlug={NEW} />,
      client,
      { withRouter: true },
    );
    const review = await screen.findByTestId("context-draft-review");
    expect(review.textContent).toContain("Proposed document");
    expect(review.textContent).toContain("An agent wrote this from a website.");
    const approve = await screen.findByRole("button", { name: /Approve/ });
    await waitFor(() => expect(approve).toHaveProperty("disabled", false));
    fireEvent.click(approve);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect((await client.context.library("p-storefront")).docs.map((d) => d.slug)).toContain(NEW);
    expect((await client.context.doc("p-storefront", NEW)).doc.meta.lastReviewedAt).toBeDefined();
    expect((await client.context.drafts("p-storefront")).drafts.map((d) => d.slug)).toEqual([
      UPDATE,
    ]);
    unmount();

    const before = (await client.context.doc("p-storefront", UPDATE)).contents;
    renderWithClient(
      <ContextPage projectId="p-storefront" slug={null} draftSlug={UPDATE} />,
      client,
      { withRouter: true },
    );
    expect((await screen.findByTestId("context-draft-review")).textContent).toContain(
      "Proposed update",
    );
    fireEvent.click(await screen.findByRole("button", { name: /Reject/ }));
    await waitFor(async () =>
      expect((await client.context.drafts("p-storefront")).drafts).toEqual([]),
    );
    expect((await client.context.doc("p-storefront", UPDATE)).contents).toBe(before);
  });
});
