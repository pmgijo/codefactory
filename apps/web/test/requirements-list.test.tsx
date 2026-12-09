import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { RequirementsPage } from "@/routes/requirements";
import { renderWithClient } from "./utils";

describe("requirements briefs", () => {
  it("confirms archiving a brief and leaves other briefs in the list", async () => {
    const client = createMockClient();
    await client.requirements.create("p-storefront", "Archive this");
    await client.requirements.create("p-storefront", "Keep this");
    renderWithClient(<RequirementsPage projectId="p-storefront" />, client, { withRouter: true });

    fireEvent.click(await screen.findByRole("button", { name: "Archive Archive this" }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/manual edits/)).toBeTruthy();
    expect(within(dialog).getByText(/Jira tickets and/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("link", { name: /Archive this/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Archive Archive this" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Archive brief" }),
    );
    await waitFor(() => expect(screen.queryByRole("link", { name: /Archive this/ })).toBeNull());
    expect(screen.getByRole("link", { name: /Keep this/ })).toBeTruthy();
  });
});
