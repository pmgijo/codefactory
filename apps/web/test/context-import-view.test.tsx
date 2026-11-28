import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { MOCK_IMPORT_ID } from "@/lib/api/mock/context-import-demo";
import { ContextPage } from "@/routes/context";
import { ContextImportPage } from "@/routes/context-import";
import { renderWithClient } from "./utils";

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));

/** The import view (§12.7): the stages as columns, topics as cards, and what waits on a person. */

const PROJECT = "p-storefront";

const renderView = (client = createMockClient()) =>
  renderWithClient(<ContextImportPage projectId={PROJECT} importId={MOCK_IMPORT_ID} />, client, {
    withRouter: true,
  });

describe("import view", () => {
  it("shows the five stages with each topic on its own, and the lane of what waits on you", async () => {
    renderView();
    const stages = await screen.findAllByTestId("import-stage");
    expect(stages.map((s) => s.getAttribute("data-stage"))).toEqual([
      "Collect",
      "Plan",
      "Write",
      "Check",
      "To review",
    ]);
    const cardsOf = (stage: HTMLElement) =>
      within(stage)
        .getAllByTestId("import-card")
        .map((c) => c.getAttribute("data-card"));
    expect(stages.map(cardsOf)).toEqual([
      ["collect"],
      ["plan"],
      ["t4", "t5"],
      ["t3"],
      ["t1", "t2"],
    ]);

    const lane = screen.getByTestId("import-needs-you");
    expect(
      within(lane)
        .getAllByTestId("import-need")
        .map((n) => n.getAttribute("data-need")),
    ).toEqual(["review_failed", "retry", "review"]);
    // The failed check says so on its card, with a way to the draft.
    expect(lane.textContent).toContain("Failed its check twice: review it");
    expect(within(lane).getAllByRole("link", { name: /Review/ })).toHaveLength(2);

    expect(screen.getByTestId("import-state").textContent).toBe("Writing and checking");
    expect(screen.getByTestId("import-spend").textContent).toContain("$0.83 of $3.00");
    expect(screen.getAllByTestId("import-card-cost").length).toBeGreaterThan(3);
  });

  it("opens a card's details: its check's findings and its source pages", async () => {
    renderView();
    const stages = await screen.findAllByTestId("import-stage");
    const review = stages[4] as HTMLElement;
    const failed = within(review)
      .getAllByTestId("import-card")
      .find((c) => c.getAttribute("data-card") === "t2") as HTMLElement;
    fireEvent.click(failed);
    const sheet = await screen.findByTestId("import-sheet");
    expect(within(sheet).getByTestId("import-sheet-check").textContent).toContain(
      "The page says the last four digits stay visible",
    );
    expect(within(sheet).getByTestId("import-sheet-pages").textContent).toContain("PII handling");
    expect(sheet.textContent).toContain("security/pii-handling");
  });

  it("retries a failed topic, and stops and resumes the import", async () => {
    const client = createMockClient();
    renderView(client);
    const lane = await screen.findByTestId("import-needs-you");
    fireEvent.click(within(lane).getByRole("button", { name: /Retry/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Topic put back to work"));
    await waitFor(() =>
      expect(
        within(screen.getByTestId("import-needs-you"))
          .getAllByTestId("import-need")
          .map((n) => n.getAttribute("data-need")),
      ).toEqual(["review_failed", "review"]),
    );

    fireEvent.click(screen.getByRole("button", { name: /Stop/ }));
    await waitFor(() =>
      expect(screen.getByTestId("import-state").textContent).toContain("Stopped"),
    );
    // The stopped import is itself in the lane, first.
    expect(
      within(screen.getByTestId("import-needs-you"))
        .getAllByTestId("import-need")[0]
        ?.getAttribute("data-need"),
    ).toBe("resume");

    fireEvent.click(
      within(screen.getByTestId("import-header")).getByRole("button", { name: /Resume/ }),
    );
    const dialog = await screen.findByTestId("import-resume-dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Resume/ }));
    await waitFor(() =>
      expect(screen.getByTestId("import-state").textContent).toBe("Writing and checking"),
    );
    expect((await client.context.importView(PROJECT, MOCK_IMPORT_ID)).import.state).toBe("working");
  });

  it("links to the import from the Context page, and shows a draft's check where it is reviewed", async () => {
    const { unmount } = renderWithClient(
      <ContextPage projectId={PROJECT} slug={null} />,
      createMockClient(),
      { withRouter: true },
    );
    const link = await screen.findByTestId("context-import-link");
    expect(link.textContent).toContain("policies.example");
    expect(link.textContent).toContain("Writing and checking");
    unmount();

    renderWithClient(
      <ContextPage projectId={PROJECT} slug={null} draftSlug="security/pii-handling" />,
      createMockClient(),
      { withRouter: true },
    );
    const check = await screen.findByTestId("draft-check");
    expect(check.getAttribute("data-verdict")).toBe("fail");
    expect(check.textContent).toContain("failed its check against the source pages twice");
    expect(within(check).getByTestId("check-findings").textContent).toContain("altered");
  });
});
