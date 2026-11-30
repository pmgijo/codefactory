import type { Project } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { describe, expect, it, vi } from "vitest";
import { AutonomyDialog } from "@/components/factory/autonomy-dialog";
import { ProjectTiersSettings } from "@/components/project/project-tiers";
import { createMockClient } from "@/lib/api/mock";
import { projects } from "@/lib/api/mock/fixtures/world";
import { renderWithClient } from "./utils";

const storefront = projects.find((p) => p.id === "p-storefront") as Project;
const notes = projects.find((p) => p.id === "p-notes") as Project;

const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;

/** Waits for the runner's providers to reach the picker. */
async function providersIn(label: string) {
  const picker = (await screen.findByLabelText(label)) as HTMLSelectElement;
  await waitFor(() => expect(picker.querySelector('option[value="claude"]')).toBeTruthy());
  return picker;
}

describe("the factory's models per step", () => {
  it("shows every tier unset, saves one tier and disables the rows when switched off", async () => {
    const success = vi.spyOn(toast, "success").mockImplementation(() => "t");
    const client = createMockClient();
    const setMode = vi.spyOn(client.factory, "setMode");
    renderWithClient(<AutonomyDialog project={storefront} open onOpenChange={() => {}} />, client, {
      withRouter: true,
    });

    const strong = await providersIn("Strong tier provider");
    for (const tier of ["Strong", "Mid", "Small"]) {
      expect(select(`${tier} tier provider`).selectedOptions[0]?.textContent).toBe("Not set");
      expect(select(`${tier} tier model`).disabled).toBe(true);
    }
    expect(screen.getByTestId("tier-cache-note").textContent).toMatch(/prompt cache/);
    // Only providers whose capabilities say they can switch live are named.
    expect(screen.getByTestId("tier-cache-note").textContent).toMatch(/Claude Code/);
    expect(screen.getByTestId("tier-cache-note").textContent).not.toMatch(/Codex/);

    fireEvent.change(strong, { target: { value: "claude" } });
    fireEvent.change(select("Strong tier model"), { target: { value: "opus" } });
    fireEvent.click(screen.getByRole("switch", { name: "Use models per step" }));
    expect(select("Strong tier provider").disabled).toBe(true);
    expect(select("Mid tier provider").disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() => expect(setMode).toHaveBeenCalled());
    expect(setMode.mock.calls[0]?.[1].tuning).toMatchObject({
      tiersEnabled: false,
      tiers: { strong: { provider: "claude", model: "opus" }, mid: null, small: null },
    });
    success.mockRestore();
  });
});

describe("a project's models per step", () => {
  it("shows Strong unset, sends a patch naming only it, and null to unset it", async () => {
    const client = createMockClient();
    const update = vi.spyOn(client, "updateProject");
    renderWithClient(<ProjectTiersSettings project={notes} />, client, { withRouter: true });

    const strong = await providersIn("Strong tier provider");
    expect(strong.selectedOptions[0]?.textContent).toBe("Not set");
    expect(screen.queryByLabelText("Mid tier provider")).toBeNull();
    expect(screen.getByText(/Sessions you start keep the model you pick/)).toBeTruthy();
    // No running session switches model here, so the prompt-cache note is the factory's only.
    expect(screen.queryByTestId("tier-cache-note")).toBeNull();

    fireEvent.change(strong, { target: { value: "claude" } });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]).toEqual([
      "p-notes",
      { tiers: { tiers: { strong: { provider: "claude", model: null } } } },
    ]);

    fireEvent.change(strong, { target: { value: "" } });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1]?.[1]).toEqual({ tiers: { tiers: { strong: null } } });
  });

  it("disables Strong while the switch is off, and isn't shown for a factory project", async () => {
    const off = {
      ...notes,
      tiers: { tiers: { strong: null, mid: null, small: null }, enabled: false },
    };
    const { unmount } = renderWithClient(<ProjectTiersSettings project={off} />, undefined, {
      withRouter: true,
    });
    expect((await providersIn("Strong tier provider")).disabled).toBe(true);
    expect(select("Strong tier model").disabled).toBe(true);
    unmount();

    // A factory project's tiers are in its factory settings; no router needed, nothing renders.
    const { container } = renderWithClient(<ProjectTiersSettings project={storefront} />);
    expect(container.innerHTML).toBe("");
  });
});
