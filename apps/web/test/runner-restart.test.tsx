import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RunnerRestart } from "@/components/settings/runner-restart";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

describe("runner restart", () => {
  it("asks for confirmation before requesting the restart", async () => {
    const client = createMockClient();
    const restart = vi.spyOn(client, "restartRunner");
    renderWithClient(<RunnerRestart />, client);
    const button = await screen.findByRole("button", { name: "Restart runner" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button);
    expect(restart).not.toHaveBeenCalled();
    expect(screen.getByText(/up to five minutes/)).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Restart runner" }),
    );
    await waitFor(() => expect(restart).toHaveBeenCalledOnce());
  });
});
