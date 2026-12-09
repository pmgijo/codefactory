import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { RequirementsPage } from "@/routes/requirements";
import { renderWithClient } from "./utils";

describe("Teams chat source range", () => {
  it("defaults to all available messages and submits a validated number of days", async () => {
    const client = createMockClient();
    const brief = await client.requirements.create("p-storefront", "Teams");
    vi.spyOn(client.teams, "status").mockResolvedValue({
      state: "connected",
      connection: "teams_web",
      account: null,
      transcripts: false,
      error: null,
    });
    vi.spyOn(client.teams, "chats").mockResolvedValue({
      chats: [{ id: "48:notes", name: "Personal notes", kind: "one_on_one", updatedAt: null }],
    });
    const add = vi.spyOn(client.requirements, "addSource");
    renderWithClient(<RequirementsPage projectId="p-storefront" briefId={brief.id} />, client, {
      withRouter: true,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    const dialog = screen.getByRole("dialog", { name: "Add a source" });
    fireEvent.click(within(dialog).getByRole("tab", { name: "Teams" }));
    fireEvent.click(await within(dialog).findByRole("option", { name: /Personal notes/ }));
    const range = within(dialog).getByLabelText("Chat message range");
    expect((range as HTMLSelectElement).value).toBe("all");
    fireEvent.change(range, { target: { value: "days" } });
    const days = within(dialog).getByLabelText("Number of days");
    const submit = within(dialog).getByRole("button", { name: "Add source" });
    expect(submit.hasAttribute("disabled")).toBe(true);
    fireEvent.change(days, { target: { value: "0" } });
    expect(submit.hasAttribute("disabled")).toBe(true);
    fireEvent.change(days, { target: { value: "7" } });
    expect(submit.hasAttribute("disabled")).toBe(false);
    fireEvent.click(submit);
    await waitFor(() =>
      expect(add).toHaveBeenCalledWith(
        "p-storefront",
        brief.id,
        expect.objectContaining({ from: "teams_chat", chatId: "48:notes", lastDays: 7 }),
      ),
    );
  });
});
