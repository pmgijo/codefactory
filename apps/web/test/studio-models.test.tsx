import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StudioModelSettings } from "@/components/settings/studio-models";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

describe("Product Studio's models", () => {
  it("says what Auto runs, and saves a choice for that kind of step only", async () => {
    const client = createMockClient();
    const save = vi.spyOn(client, "updateSettings");
    renderWithClient(<StudioModelSettings />, client, { withRouter: true });
    const judgement = await screen.findByRole("button", { name: /Auto: Sonnet/ });
    expect(screen.getByRole("button", { name: /Auto: Haiku/ })).toBeTruthy();
    fireEvent.click(judgement);
    fireEvent.click((await screen.findAllByRole("option", { name: /Opus/ }))[0] as HTMLElement);
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[0]).toEqual({
      studioModels: { judgement: { provider: "claude", model: expect.stringMatching(/opus/) } },
    });
  });
});
